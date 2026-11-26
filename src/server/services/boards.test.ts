import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '../db/client.ts'
import {
  boards as boardsTable,
  cardLabels,
  cards,
  checklistItems,
  checklists,
  labels,
} from '../db/schema.ts'
import {
  archiveBoard,
  archiveList,
  createBoard,
  createList,
  getArchive,
  getBoard,
  highlightList,
  listBoards,
  moveList,
  renameBoard,
  restoreList,
  setBoardColor,
} from './boards.ts'
import { archiveCard, createCard } from './cards.ts'
import { InvalidInputError, NotFoundError } from './errors.ts'

describe('чтение доски', () => {
  it('доска без единого списка читается, а не падает', async () => {
    const board = await createBoard({ title: 'Пустая' })
    const full = await getBoard(board.id)

    expect(full.lists).toEqual([])
    expect(full.labels).toEqual([])
  })

  it('списки и карточки идут по рангам, архив скрыт', async () => {
    const board = await createBoard({ title: 'Доска' })
    const backlog = await createList({ boardId: board.id, title: 'Бэклог' })
    const done = await createList({ boardId: board.id, title: 'Готово' })

    const first = await createCard({ listId: backlog.id, title: 'первая' })
    await createCard({ listId: backlog.id, title: 'вторая' })
    await archiveCard(first.id)

    const full = await getBoard(board.id)
    expect(full.lists.map((l) => l.title)).toEqual(['Бэклог', 'Готово'])
    expect(full.lists[0].cards.map((c) => c.title)).toEqual(['вторая'])

    await archiveList(done.id)
    expect((await getBoard(board.id)).lists.map((l) => l.title)).toEqual(['Бэклог'])
  })

  it('значки карточки: метки, описание, прогресс чек-листа, срок', async () => {
    const board = await createBoard({ title: 'Доска' })
    const list = await createList({ boardId: board.id, title: 'Бэклог' })
    const card = await createCard({ listId: list.id, title: 'с начинкой' })
    const plain = await createCard({ listId: list.id, title: 'пустая' })

    const due = new Date('2026-09-01T09:00:00.000Z')
    await db
      .update(cards)
      .set({ description: '**важное**', dueAt: due, dueDone: true })
      .where(eq(cards.id, card.id))

    const [red] = await db
      .insert(labels)
      .values({ boardId: board.id, name: 'срочно', color: 'red' })
      .returning({ id: labels.id })
    await db.insert(cardLabels).values({ cardId: card.id, labelId: red.id })

    const [checklist] = await db
      .insert(checklists)
      .values({ cardId: card.id, title: 'шаги', rank: 'a0' })
      .returning({ id: checklists.id })
    await db.insert(checklistItems).values([
      { checklistId: checklist.id, title: 'раз', done: true, rank: 'a0' },
      { checklistId: checklist.id, title: 'два', done: false, rank: 'a1' },
      { checklistId: checklist.id, title: 'три', done: false, rank: 'a2' },
    ])

    const [filled, empty] = (await getBoard(board.id)).lists[0].cards

    expect(filled.hasDescription).toBe(true)
    expect(filled.checklistDone).toBe(1)
    expect(filled.checklistTotal).toBe(3)
    expect(filled.dueAt?.toISOString()).toBe(due.toISOString())
    expect(filled.dueDone).toBe(true)
    expect(filled.labels.map((l) => l.color)).toEqual(['red'])

    expect(empty.id).toBe(plain.id)
    expect(empty.hasDescription).toBe(false)
    expect(empty.checklistTotal).toBe(0)
    expect(empty.labels).toEqual([])
  })

  it('заархивированной доски нет ни в списке, ни в чтении', async () => {
    const board = await createBoard({ title: 'Доска' })
    await db
      .update(boardsTable)
      .set({ archivedAt: new Date() })
      .where(eq(boardsTable.id, board.id))

    expect(await listBoards()).toEqual([])
    await expect(getBoard(board.id)).rejects.toThrow(NotFoundError)
  })
})

describe('списки', () => {
  it('восстановление возвращает список в конец доски', async () => {
    const board = await createBoard({ title: 'Доска' })
    const first = await createList({ boardId: board.id, title: 'Первый' })
    await createList({ boardId: board.id, title: 'Второй' })

    await archiveList(first.id)
    await restoreList(first.id)

    expect((await getBoard(board.id)).lists.map((l) => l.title)).toEqual(['Второй', 'Первый'])
  })

  it('перестановка списка внутри доски', async () => {
    const board = await createBoard({ title: 'Доска' })
    const first = await createList({ boardId: board.id, title: 'Первый' })
    const second = await createList({ boardId: board.id, title: 'Второй' })
    const third = await createList({ boardId: board.id, title: 'Третий' })

    await moveList({ listId: third.id, prevListId: first.id, nextListId: second.id })
    expect((await getBoard(board.id)).lists.map((l) => l.title)).toEqual([
      'Первый',
      'Третий',
      'Второй',
    ])

    await moveList({ listId: first.id, prevListId: second.id, nextListId: null })
    expect((await getBoard(board.id)).lists.map((l) => l.title)).toEqual([
      'Третий',
      'Второй',
      'Первый',
    ])
  })

  it('архивный список не мешает встать между видимыми', async () => {
    const board = await createBoard({ title: 'Доска' })
    const first = await createList({ boardId: board.id, title: 'Первый' })
    const second = await createList({ boardId: board.id, title: 'Второй' })
    const third = await createList({ boardId: board.id, title: 'Третий' })
    const fourth = await createList({ boardId: board.id, title: 'Четвёртый' })

    // ранг архивного остаётся занятым: место между первым и третьим — ровно его
    await archiveList(second.id)
    await moveList({ listId: fourth.id, prevListId: first.id, nextListId: third.id })

    expect((await getBoard(board.id)).lists.map((l) => l.title)).toEqual([
      'Первый',
      'Четвёртый',
      'Третий',
    ])
  })

  it('архивный список в начале доски не мешает встать первым', async () => {
    const board = await createBoard({ title: 'Доска' })
    const first = await createList({ boardId: board.id, title: 'Первый' })
    const second = await createList({ boardId: board.id, title: 'Второй' })
    const third = await createList({ boardId: board.id, title: 'Третий' })

    await archiveList(first.id)
    await moveList({ listId: third.id, prevListId: null, nextListId: second.id })

    expect((await getBoard(board.id)).lists.map((l) => l.title)).toEqual(['Третий', 'Второй'])
  })

  it('сосед с чужой доски не принимается', async () => {
    const board = await createBoard({ title: 'Доска' })
    const other = await createBoard({ title: 'Чужая' })
    const list = await createList({ boardId: board.id, title: 'Список' })
    const alien = await createList({ boardId: other.id, title: 'Чужой список' })

    await expect(moveList({ listId: list.id, prevListId: alien.id })).rejects.toThrow(
      InvalidInputError,
    )
  })

  it('список не может быть соседом самому себе', async () => {
    const board = await createBoard({ title: 'Доска' })
    const list = await createList({ boardId: board.id, title: 'Список' })

    await expect(moveList({ listId: list.id, nextListId: list.id })).rejects.toThrow(
      InvalidInputError,
    )
  })

  it('перестановка списка из архива — ошибка', async () => {
    const board = await createBoard({ title: 'Доска' })
    const list = await createList({ boardId: board.id, title: 'Список' })
    await archiveList(list.id)

    await expect(moveList({ listId: list.id })).rejects.toThrow(NotFoundError)
  })

  it('выделение списка снимается и видно на доске', async () => {
    const board = await createBoard({ title: 'Доска' })
    const list = await createList({ boardId: board.id, title: 'Сейчас' })

    expect(list.highlighted).toBe(false)
    expect((await highlightList(list.id, true)).highlighted).toBe(true)
    expect((await getBoard(board.id)).lists[0].highlighted).toBe(true)
    expect((await highlightList(list.id, false)).highlighted).toBe(false)
  })

  it('выделение списка из архива — ошибка', async () => {
    const board = await createBoard({ title: 'Доска' })
    const list = await createList({ boardId: board.id, title: 'Список' })
    await archiveList(list.id)

    await expect(highlightList(list.id, true)).rejects.toThrow(NotFoundError)
  })

  it('повторное восстановление — ошибка', async () => {
    const board = await createBoard({ title: 'Доска' })
    const list = await createList({ boardId: board.id, title: 'Список' })
    await expect(restoreList(list.id)).rejects.toThrow(NotFoundError)
  })
})

describe('название доски', () => {
  it('меняется с обрезкой пробелов, пустое не принимается', async () => {
    const board = await createBoard({ title: 'Доска' })

    expect((await renameBoard(board.id, '  Работа  ')).title).toBe('Работа')
    expect((await getBoard(board.id)).title).toBe('Работа')
    await expect(renameBoard(board.id, '   ')).rejects.toBeInstanceOf(InvalidInputError)
  })

  it('архивную доску не переименовывают', async () => {
    const board = await createBoard({ title: 'Доска' })
    await archiveBoard(board.id)

    await expect(renameBoard(board.id, 'Другая')).rejects.toBeInstanceOf(NotFoundError)
  })
})

describe('цвет доски', () => {
  it('новая доска берёт цвет, которого нет у живых досок', async () => {
    const first = await createBoard({ title: 'Первая' })
    const second = await createBoard({ title: 'Вторая' })

    expect(first.color).not.toBeNull()
    expect(second.color).not.toBeNull()
    expect(second.color).not.toBe(first.color)
  })

  it('цвет меняется только на цвет из набора', async () => {
    const board = await createBoard({ title: 'Доска' })

    expect((await setBoardColor(board.id, 'pink')).color).toBe('pink')
    expect((await getBoard(board.id)).color).toBe('pink')
    await expect(setBoardColor(board.id, '#ff0000')).rejects.toBeInstanceOf(InvalidInputError)
  })

  it('архивной доске цвет не меняют', async () => {
    const board = await createBoard({ title: 'Доска' })
    await archiveBoard(board.id)

    await expect(setBoardColor(board.id, 'pink')).rejects.toBeInstanceOf(NotFoundError)
  })
})

describe('архив', () => {
  it('показывает, что и откуда уехало', async () => {
    const board = await createBoard({ title: 'Доска' })
    const list = await createList({ boardId: board.id, title: 'Бэклог' })
    const spare = await createList({ boardId: board.id, title: 'Запасной' })
    const card = await createCard({ listId: list.id, title: 'карточка' })

    await archiveCard(card.id)
    await archiveList(spare.id)

    const archive = await getArchive(board.id)
    expect(archive.cards.map((c) => [c.title, c.listTitle])).toEqual([['карточка', 'Бэклог']])
    expect(archive.lists.map((l) => l.title)).toEqual(['Запасной'])
  })

  it('доска уходит в архив целиком и больше не читается', async () => {
    const board = await createBoard({ title: 'Старая' })
    const kept = await createBoard({ title: 'Живая' })
    await createList({ boardId: board.id, title: 'Бэклог' })

    await archiveBoard(board.id)

    expect((await listBoards()).map((b) => b.id)).toEqual([kept.id])
    await expect(getBoard(board.id)).rejects.toThrow(NotFoundError)
    await expect(archiveBoard(board.id)).rejects.toThrow(NotFoundError)
  })

  it('у чистой доски пуст', async () => {
    const board = await createBoard({ title: 'Доска' })
    expect(await getArchive(board.id)).toEqual({ lists: [], cards: [] })
  })
})
