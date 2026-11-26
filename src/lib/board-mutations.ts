'use client'

import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { BoardSummary } from '@/server/services/boards'
import { sendJson } from './api-client'
import { archiveKey } from './archive-query'
import { applyListMove, applyMove, type ListMovePlan, type MovePlan } from './board-move'
import { boardKey } from './board-query'
import { duesKey, timeBlocksKey } from './calendar-query'
import type { BoardView } from './board-view'
import { cardsKey } from './card-query'

/**
 * После правки доска перечитывается целиком. Оптимистично обновляется только
 * перетаскивание: там задержка видна глазом, а здесь поле и так закрывается сразу.
 * Архив перечитывается вместе с доской: любая правка перекладывает элемент между ними.
 * Открытая панель гасится вся, корнем ключа, — тем же приёмом, что и в `useBoardEvents`.
 * Сроки на календарной сетке тоже: правка доски двигает и их. И тайм-блоки — потому что
 * блок показывает карточку: её заголовок и отметку «выполнено». Остальное на сетке —
 * события и задачи Google — от правки доски не меняется.
 */
function useBoardChange<T = void, R = unknown>(boardId: string, request: (input: T) => Promise<R>) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: request,
    onSuccess: () => void refreshBoard(client, boardId),
  })
}

function refreshBoard(client: QueryClient, boardId: string): Promise<unknown> {
  return Promise.all([
    client.invalidateQueries({ queryKey: boardKey(boardId) }),
    client.invalidateQueries({ queryKey: archiveKey(boardId) }),
    client.invalidateQueries({ queryKey: cardsKey }),
    client.invalidateQueries({ queryKey: duesKey }),
    client.invalidateQueries({ queryKey: timeBlocksKey }),
  ])
}

export const useCreateBoard = () =>
  useMutation({
    mutationFn: (title: string) => sendJson<BoardSummary>('POST', '/api/boards', { title }),
  })

export const useSetBoardColor = (boardId: string) =>
  useBoardChange(boardId, (color: string) =>
    sendJson<BoardSummary>('PATCH', `/api/boards/${boardId}`, { color }),
  )

export const useRenameBoard = (boardId: string) =>
  useBoardChange(boardId, (title: string) =>
    sendJson<BoardSummary>('PATCH', `/api/boards/${boardId}`, { title }),
  )

/** Саму доску не перечитываем: слот опустеет, а запрос вернул бы 404. */
export function useArchiveBoard(boardId: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: () => sendJson('PATCH', `/api/boards/${boardId}`, { archived: true }),
    onSuccess: () =>
      Promise.all(
        [cardsKey, duesKey, timeBlocksKey].map((queryKey) => client.invalidateQueries({ queryKey })),
      ),
  })
}

export const useCreateList = (boardId: string) =>
  useBoardChange(boardId, (title: string) =>
    sendJson('POST', `/api/boards/${boardId}/lists`, { title }),
  )

export const useRenameList = (boardId: string, listId: string) =>
  useBoardChange(boardId, (title: string) => sendJson('PATCH', `/api/lists/${listId}`, { title }))

export const useHighlightList = (boardId: string, listId: string) =>
  useBoardChange(boardId, (highlighted: boolean) =>
    sendJson('PATCH', `/api/lists/${listId}`, { highlighted }),
  )

export const useCreateCard = (boardId: string, listId: string) =>
  useBoardChange(boardId, (title: string) =>
    sendJson('POST', `/api/lists/${listId}/cards`, { title }),
  )

export const useRenameCard = (boardId: string, cardId: string) =>
  useBoardChange(boardId, (title: string) => sendJson('PATCH', `/api/cards/${cardId}`, { title }))

export const useDescribeCard = (boardId: string, cardId: string) =>
  useBoardChange(boardId, (description: string | null) =>
    sendJson('PATCH', `/api/cards/${cardId}`, { description }),
  )

export type DueDraft = { date: string; time: string | null } | null

export const useSetCardDue = (boardId: string, cardId: string) =>
  useBoardChange(boardId, (due: DueDraft) => sendJson('PATCH', `/api/cards/${cardId}`, { due }))

export const useSetCardDueDone = (boardId: string, cardId: string) =>
  useBoardChange(boardId, (dueDone: boolean) =>
    sendJson('PATCH', `/api/cards/${cardId}`, { dueDone }),
  )

/**
 * Перенос срока по календарной сетке. Доска и карточка приходят с самим переносом, а не
 * зашиты в хук: тащат ту полосу, за которую взялись. Перечитывание возвращается наружу,
 * как в календарных мутациях, — тогда `onSettled` наступает после него, и полоса не
 * прыгает назад на время запроса.
 */
export function useMoveCardDue() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: ({ cardId, due }: { boardId: string; cardId: string; due: DueDraft }) =>
      sendJson('PATCH', `/api/cards/${cardId}`, { due }),
    onSuccess: (_result, { boardId }) => refreshBoard(client, boardId),
  })
}

const setArchived = (url: string, archived: boolean) => () => sendJson('PATCH', url, { archived })

export const useArchiveList = (boardId: string, listId: string) =>
  useBoardChange(boardId, setArchived(`/api/lists/${listId}`, true))

export const useRestoreList = (boardId: string, listId: string) =>
  useBoardChange(boardId, setArchived(`/api/lists/${listId}`, false))

export const useArchiveCard = (boardId: string, cardId: string) =>
  useBoardChange(boardId, setArchived(`/api/cards/${cardId}`, true))

export const useRestoreCard = (boardId: string, cardId: string) =>
  useBoardChange(boardId, setArchived(`/api/cards/${cardId}`, false))

export type MoveInput = MovePlan & { boardId: string; cardId: string }

/**
 * Единственная оптимистичная мутация: карточка встаёт на место мгновенно, запрос уходит
 * следом, ошибка возвращает доску как была. Ранг с клиента не уходит — только соседи.
 */
export function useMoveCard() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: ({ cardId, listId, prevCardId, nextCardId }: MoveInput) =>
      sendJson('PATCH', `/api/cards/${cardId}`, { listId, prevCardId, nextCardId }),

    onMutate: async ({ boardId, cardId, ...plan }) => {
      // иначе ответ запроса, ушедшего до броска, перезапишет только что переложенную доску
      await client.cancelQueries({ queryKey: boardKey(boardId) })

      const previous = client.getQueryData<BoardView>(boardKey(boardId))
      if (previous) client.setQueryData(boardKey(boardId), applyMove(previous, cardId, plan))
      return { previous }
    },

    onError: (_error, { boardId }, context) => {
      if (context?.previous) client.setQueryData(boardKey(boardId), context.previous)
    },

    onSettled: (_data, _error, { boardId }) => {
      void client.invalidateQueries({ queryKey: boardKey(boardId) })
    },
  })
}

export type ListMoveInput = ListMovePlan & { boardId: string; listId: string }

/** Перестановка списка. Оптимистично, как и карточка: ранг считает сервис. */
export function useMoveList() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: ({ listId, prevListId, nextListId }: ListMoveInput) =>
      sendJson('PATCH', `/api/lists/${listId}`, { prevListId, nextListId }),

    onMutate: async ({ boardId, listId, ...plan }) => {
      await client.cancelQueries({ queryKey: boardKey(boardId) })

      const previous = client.getQueryData<BoardView>(boardKey(boardId))
      if (previous) client.setQueryData(boardKey(boardId), applyListMove(previous, listId, plan))
      return { previous }
    },

    onError: (_error, { boardId }, context) => {
      if (context?.previous) client.setQueryData(boardKey(boardId), context.previous)
    },

    onSettled: (_data, _error, { boardId }) => {
      void client.invalidateQueries({ queryKey: boardKey(boardId) })
    },
  })
}

/**
 * Перенос карточки на другую доску. Перечитываются обе доски: карточка ушла с одной
 * и появилась на другой.
 */
export function useTransferCard(boardId: string, cardId: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: ({ listId }: { listId: string; targetBoardId: string }) =>
      sendJson('POST', `/api/cards/${cardId}/transfer`, { listId }),

    onSuccess: (_data, { targetBoardId }) => {
      for (const id of new Set([boardId, targetBoardId])) {
        void client.invalidateQueries({ queryKey: boardKey(id) })
        void client.invalidateQueries({ queryKey: archiveKey(id) })
      }
    },
  })
}
