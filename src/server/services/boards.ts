import { and, asc, count, desc, eq, gt, isNull, sql } from 'drizzle-orm'
import { LABEL_COLORS, isLabelColor } from '../../lib/label-colors.ts'
import { db } from '../db/client.ts'
import {
  boards,
  cardLabels,
  cards,
  checklistItems,
  checklists,
  labels,
  lists,
} from '../db/schema.ts'
import { publishBoardChanged } from './board-events.ts'
import { InvalidInputError, NotFoundError } from './errors.ts'
import { moveWithinCollection, rankAfter, withRankRetry } from './rank.ts'
import { unmirrorCardBlocks } from './time-blocks.ts'
import { title } from './validation.ts'

export type BoardSummary = { id: string; title: string; rank: string; color: string | null }

const BOARD_SELECT = { id: boards.id, title: boards.title, rank: boards.rank, color: boards.color }

export type LabelSummary = { id: string; name: string; color: string }

export type BoardCard = {
  id: string
  title: string
  rank: string
  dueAt: Date | null
  dueHasTime: boolean
  dueDone: boolean
  hasDescription: boolean
  checklistDone: number
  checklistTotal: number
  labels: LabelSummary[]
}

export type BoardList = {
  id: string
  title: string
  rank: string
  wipLimit: number | null
  highlighted: boolean
  cards: BoardCard[]
}

export type BoardWithLists = BoardSummary & {
  labels: LabelSummary[]
  lists: BoardList[]
}

/** Доски в порядке рангов. Заархивированные не показываются. */
export async function listBoards(): Promise<BoardSummary[]> {
  return db
    .select(BOARD_SELECT)
    .from(boards)
    .where(isNull(boards.archivedAt))
    .orderBy(asc(boards.rank))
}

/**
 * Доска со списками и карточками, всё в порядке рангов. Заархивированное скрыто.
 * Метки, описание и прогресс чек-листов приходят значками: списку карточек нужен факт
 * «описание есть», а не сам текст на полтора килобайта.
 */
export async function getBoard(boardId: string): Promise<BoardWithLists> {
  const [board] = await db
    .select(BOARD_SELECT)
    .from(boards)
    .where(and(eq(boards.id, boardId), isNull(boards.archivedAt)))

  if (!board) throw new NotFoundError(`доски ${boardId} нет`)

  const boardLabels = await db
    .select({ id: labels.id, name: labels.name, color: labels.color })
    .from(labels)
    .where(eq(labels.boardId, boardId))
    .orderBy(asc(labels.name), asc(labels.color))

  const boardLists = await db
    .select({
      id: lists.id,
      title: lists.title,
      rank: lists.rank,
      wipLimit: lists.wipLimit,
      highlighted: lists.highlighted,
    })
    .from(lists)
    .where(and(eq(lists.boardId, boardId), isNull(lists.archivedAt)))
    .orderBy(asc(lists.rank))

  if (!boardLists.length) return { ...board, labels: boardLabels, lists: [] }

  const visible = and(
    eq(lists.boardId, boardId),
    isNull(cards.archivedAt),
    isNull(lists.archivedAt),
  )

  const boardCards = await db
    .select({
      id: cards.id,
      listId: cards.listId,
      title: cards.title,
      rank: cards.rank,
      dueAt: cards.dueAt,
      dueHasTime: cards.dueHasTime,
      dueDone: cards.dueDone,
      hasDescription: sql<boolean>`${cards.description} is not null and ${cards.description} <> ''`,
    })
    .from(cards)
    .innerJoin(lists, eq(cards.listId, lists.id))
    .where(visible)
    .orderBy(asc(cards.rank))

  const progress = await db
    .select({
      cardId: checklists.cardId,
      total: count(checklistItems.id),
      done: sql<number>`count(*) filter (where ${checklistItems.done})`,
    })
    .from(checklists)
    .innerJoin(checklistItems, eq(checklistItems.checklistId, checklists.id))
    .innerJoin(cards, eq(checklists.cardId, cards.id))
    .innerJoin(lists, eq(cards.listId, lists.id))
    .where(visible)
    .groupBy(checklists.cardId)

  const marks = await db
    .select({
      cardId: cardLabels.cardId,
      id: labels.id,
      name: labels.name,
      color: labels.color,
    })
    .from(cardLabels)
    .innerJoin(labels, eq(cardLabels.labelId, labels.id))
    .innerJoin(cards, eq(cardLabels.cardId, cards.id))
    .innerJoin(lists, eq(cards.listId, lists.id))
    .where(visible)
    .orderBy(asc(labels.name), asc(labels.color))

  const progressByCard = new Map(progress.map((p) => [p.cardId, p]))
  const labelsByCard = new Map<string, LabelSummary[]>()
  for (const { cardId, ...label } of marks) {
    const bucket = labelsByCard.get(cardId)
    if (bucket) bucket.push(label)
    else labelsByCard.set(cardId, [label])
  }

  const cardsByList = new Map<string, BoardCard[]>()
  for (const { listId, ...card } of boardCards) {
    const counted = progressByCard.get(card.id)
    const enriched: BoardCard = {
      ...card,
      checklistDone: Number(counted?.done ?? 0),
      checklistTotal: Number(counted?.total ?? 0),
      labels: labelsByCard.get(card.id) ?? [],
    }
    const bucket = cardsByList.get(listId)
    if (bucket) bucket.push(enriched)
    else cardsByList.set(listId, [enriched])
  }

  return {
    ...board,
    labels: boardLabels,
    lists: boardLists.map((list) => ({ ...list, cards: cardsByList.get(list.id) ?? [] })),
  }
}

/** Новая доска встаёт в конец списка досок и берёт первый цвет, которого нет у живых досок. */
export async function createBoard(input: { title: string }): Promise<BoardSummary> {
  const name = title(input.title, 'доска')

  const taken = await db
    .select({ color: boards.color })
    .from(boards)
    .where(isNull(boards.archivedAt))
  const used = new Set(taken.map((board) => board.color))
  const color = (LABEL_COLORS.find((one) => !used.has(one.id)) ?? LABEL_COLORS[0]).id

  return withRankRetry(async () => {
    const [last] = await db
      .select({ rank: boards.rank })
      .from(boards)
      .orderBy(desc(boards.rank))
      .limit(1)

    const [created] = await db
      .insert(boards)
      .values({ title: name, rank: rankAfter(last?.rank ?? null), color })
      .returning(BOARD_SELECT)

    return created
  })
}

export type ListSummary = {
  id: string
  title: string
  rank: string
  wipLimit: number | null
  highlighted: boolean
}

const LIST_SELECT = {
  id: lists.id,
  title: lists.title,
  rank: lists.rank,
  wipLimit: lists.wipLimit,
  highlighted: lists.highlighted,
}

/** Новый список встаёт в конец доски. */
export async function createList(input: { boardId: string; title: string }): Promise<ListSummary> {
  const name = title(input.title, 'список')

  const [board] = await db
    .select({ id: boards.id })
    .from(boards)
    .where(and(eq(boards.id, input.boardId), isNull(boards.archivedAt)))
  if (!board) throw new NotFoundError(`доски ${input.boardId} нет`)

  const created = await withRankRetry(async () => {
    const [last] = await db
      .select({ rank: lists.rank })
      .from(lists)
      .where(eq(lists.boardId, input.boardId))
      .orderBy(desc(lists.rank))
      .limit(1)

    const [inserted] = await db
      .insert(lists)
      .values({
        boardId: input.boardId,
        title: name,
        rank: rankAfter(last?.rank ?? null),
      })
      .returning(LIST_SELECT)

    return inserted
  })

  publishBoardChanged(input.boardId)
  return created
}

/** Ранг соседа. Список с другой доски — ошибка входа: позиция была бы выдумана. */
async function neighbourListRank(
  listId: string | null | undefined,
  boardId: string,
  side: string,
): Promise<string | null> {
  if (!listId) return null

  const [found] = await db
    .select({ rank: lists.rank, boardId: lists.boardId })
    .from(lists)
    .where(and(eq(lists.id, listId), isNull(lists.archivedAt)))

  if (!found) throw new NotFoundError(`соседа ${side} (${listId}) нет или он в архиве`)
  if (found.boardId !== boardId) {
    throw new InvalidInputError(`сосед ${side} (${listId}) стоит на другой доске`)
  }
  return found.rank
}

/**
 * Ранг, который сейчас идёт следом за `after`. `null` слева — начало доски.
 * Архив считается наравне с видимым: ранг архивного списка занят в уникальном индексе,
 * и место между двумя видимыми соседями бывает занято именно им.
 */
async function nextListRank(boardId: string, after: string | null): Promise<string | null> {
  const [next] = await db
    .select({ rank: lists.rank })
    .from(lists)
    .where(
      and(eq(lists.boardId, boardId), after === null ? undefined : gt(lists.rank, after)),
    )
    .orderBy(asc(lists.rank))
    .limit(1)

  return next?.rank ?? null
}

/**
 * Перестановка списка внутри доски. Ранг считается здесь и никогда не приходит
 * с клиента — инвариант 1. Запись — один UPDATE одной строки.
 */
export async function moveList(input: {
  listId: string
  prevListId?: string | null
  nextListId?: string | null
}): Promise<{ id: string; rank: string }> {
  const [list] = await db
    .select({ boardId: lists.boardId })
    .from(lists)
    .where(and(eq(lists.id, input.listId), isNull(lists.archivedAt)))

  if (!list) throw new NotFoundError(`списка ${input.listId} нет или он в архиве`)

  if (input.prevListId === input.listId || input.nextListId === input.listId) {
    throw new InvalidInputError('список не может быть соседом самому себе')
  }

  const prev = await neighbourListRank(input.prevListId, list.boardId, 'слева')
  const next = await neighbourListRank(input.nextListId, list.boardId, 'справа')

  const moved = await moveWithinCollection(
    { prev, next },
    (after) => nextListRank(list.boardId, after),
    async (rank) => {
      const [updated] = await db
        .update(lists)
        .set({ rank, updatedAt: new Date() })
        .where(and(eq(lists.id, input.listId), isNull(lists.archivedAt)))
        .returning({ id: lists.id, rank: lists.rank })

      return updated
    },
  )

  publishBoardChanged(list.boardId)
  return moved
}

export async function renameList(listId: string, newTitle: string): Promise<ListSummary> {
  const name = title(newTitle, 'список')

  const [updated] = await db
    .update(lists)
    .set({ title: name, updatedAt: new Date() })
    .where(and(eq(lists.id, listId), isNull(lists.archivedAt)))
    .returning({ ...LIST_SELECT, boardId: lists.boardId })

  if (!updated) throw new NotFoundError(`списка ${listId} нет или он в архиве`)

  const { boardId, ...list } = updated
  publishBoardChanged(boardId)
  return list
}

/** Выделение списка: доска показывает его иначе. Ограничений на число выделенных нет. */
export async function highlightList(listId: string, highlighted: boolean): Promise<ListSummary> {
  const [updated] = await db
    .update(lists)
    .set({ highlighted, updatedAt: new Date() })
    .where(and(eq(lists.id, listId), isNull(lists.archivedAt)))
    .returning({ ...LIST_SELECT, boardId: lists.boardId })

  if (!updated) throw new NotFoundError(`списка ${listId} нет или он в архиве`)

  const { boardId, ...list } = updated
  publishBoardChanged(boardId)
  return list
}

export async function renameBoard(boardId: string, newTitle: string): Promise<BoardSummary> {
  const name = title(newTitle, 'доска')

  const [updated] = await db
    .update(boards)
    .set({ title: name, updatedAt: new Date() })
    .where(and(eq(boards.id, boardId), isNull(boards.archivedAt)))
    .returning(BOARD_SELECT)

  if (!updated) throw new NotFoundError(`доски ${boardId} нет или она в архиве`)

  publishBoardChanged(updated.id)
  return updated
}

/** Цвет доски — из набора цветов меток: им на сетке окрашены её сроки и тайм-блоки. */
export async function setBoardColor(boardId: string, color: string): Promise<BoardSummary> {
  if (!isLabelColor(color)) throw new InvalidInputError(`доска: цвета «${color}» нет в наборе`)

  const [updated] = await db
    .update(boards)
    .set({ color, updatedAt: new Date() })
    .where(and(eq(boards.id, boardId), isNull(boards.archivedAt)))
    .returning(BOARD_SELECT)

  if (!updated) throw new NotFoundError(`доски ${boardId} нет или она в архиве`)

  publishBoardChanged(updated.id)
  return updated
}

/** Доска уезжает в архив целиком: списки и карточки внутри остаются как были. */
export async function archiveBoard(boardId: string): Promise<{ id: string }> {
  const inside = await db
    .select({ id: cards.id })
    .from(cards)
    .innerJoin(lists, eq(cards.listId, lists.id))
    .where(eq(lists.boardId, boardId))
  await unmirrorCardBlocks(inside.map((card) => card.id))

  const now = new Date()

  const [archived] = await db
    .update(boards)
    .set({ archivedAt: now, updatedAt: now })
    .where(and(eq(boards.id, boardId), isNull(boards.archivedAt)))
    .returning({ id: boards.id })

  if (!archived) throw new NotFoundError(`доски ${boardId} нет или она уже в архиве`)

  publishBoardChanged(archived.id)
  return archived
}

/** Список уезжает в архив вместе с содержимым: карточки внутри остаются как были. */
export async function archiveList(listId: string): Promise<{ id: string }> {
  const inside = await db.select({ id: cards.id }).from(cards).where(eq(cards.listId, listId))
  await unmirrorCardBlocks(inside.map((card) => card.id))

  const now = new Date()

  const [archived] = await db
    .update(lists)
    .set({ archivedAt: now, updatedAt: now })
    .where(and(eq(lists.id, listId), isNull(lists.archivedAt)))
    .returning({ id: lists.id, boardId: lists.boardId })

  if (!archived) throw new NotFoundError(`списка ${listId} нет или он уже в архиве`)

  publishBoardChanged(archived.boardId)
  return { id: archived.id }
}

/** Возвращает список в конец доски: прежнее место могли занять. */
export async function restoreList(listId: string): Promise<ListSummary> {
  const [found] = await db
    .select({ id: lists.id, boardId: lists.boardId })
    .from(lists)
    .where(and(eq(lists.id, listId), sql`${lists.archivedAt} is not null`))

  if (!found) throw new NotFoundError(`списка ${listId} нет в архиве`)

  const restored = await withRankRetry(async () => {
    const [last] = await db
      .select({ rank: lists.rank })
      .from(lists)
      .where(and(eq(lists.boardId, found.boardId), isNull(lists.archivedAt)))
      .orderBy(desc(lists.rank))
      .limit(1)

    const [updated] = await db
      .update(lists)
      .set({ archivedAt: null, rank: rankAfter(last?.rank ?? null), updatedAt: new Date() })
      .where(eq(lists.id, listId))
      .returning(LIST_SELECT)

    return updated
  })

  publishBoardChanged(found.boardId)
  return restored
}

export type Archive = {
  lists: { id: string; title: string; archivedAt: Date }[]
  cards: { id: string; title: string; listId: string; listTitle: string; archivedAt: Date }[]
}

/** Отдельный экран: что уехало в архив и откуда. Свежее сверху. */
export async function getArchive(boardId: string): Promise<Archive> {
  const [board] = await db.select({ id: boards.id }).from(boards).where(eq(boards.id, boardId))
  if (!board) throw new NotFoundError(`доски ${boardId} нет`)

  const archivedLists = await db
    .select({ id: lists.id, title: lists.title, archivedAt: lists.archivedAt })
    .from(lists)
    .where(and(eq(lists.boardId, boardId), sql`${lists.archivedAt} is not null`))
    .orderBy(desc(lists.archivedAt))

  const archivedCards = await db
    .select({
      id: cards.id,
      title: cards.title,
      listId: cards.listId,
      listTitle: lists.title,
      archivedAt: cards.archivedAt,
    })
    .from(cards)
    .innerJoin(lists, eq(cards.listId, lists.id))
    .where(and(eq(lists.boardId, boardId), sql`${cards.archivedAt} is not null`))
    .orderBy(desc(cards.archivedAt))

  return {
    lists: archivedLists as Archive['lists'],
    cards: archivedCards as Archive['cards'],
  }
}
