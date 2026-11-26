'use client'

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { sendJson } from './api-client'
import type { RepeatRule } from './calendar-repeat'
import { calendarRoots } from './calendar-query'
import type { EventWriteResult } from '@/server/services/google-events'
import type { TaskSlot, TaskWriteResult } from '@/server/services/google-tasks'
import type { EventTimesInput } from './calendar-view'

/**
 * После записи календарь перечитывается весь, обоими корнями: событие могло уехать в
 * соседнее окно, а какие из них прочитаны — здесь неизвестно. Инвалидация возвращается
 * наружу, а не гасится: тогда `onSettled` наступает после перечитывания, и снятая
 * заготовка не оставит дырку на месте события, которое ещё не приехало.
 */
function useCalendarChange<TInput, TResult>(request: (input: TInput) => Promise<TResult>) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: request,
    onSuccess: () =>
      Promise.all(calendarRoots.map((key) => client.invalidateQueries({ queryKey: key }))),
  })
}

export type NewEvent = {
  calendarId: string
  title: string
  description?: string
  times: EventTimesInput
  repeat?: RepeatRule
}

export const useCreateEvent = () =>
  useCalendarChange((draft: NewEvent) => sendJson('POST', '/api/calendar/events', draft))

export const useSetEventRepeat = (id: string) =>
  useCalendarChange((repeat: RepeatRule) =>
    sendJson<EventWriteResult>('PUT', `/api/calendar/events/${id}/repeat`, { repeat }),
  )

export const useSetEventTimes = () =>
  useCalendarChange(({ id, times }: { id: string; times: EventTimesInput }) =>
    sendJson('PATCH', `/api/calendar/events/${id}`, { times }),
  )

/** Правка события полями панели: уходит только то, что действительно правили. */
export type EventEdit = { title?: string; description?: string; times?: EventTimesInput }

export const useEditEvent = (id: string) =>
  useCalendarChange((changes: EventEdit) =>
    sendJson<EventWriteResult>('PATCH', `/api/calendar/events/${id}`, changes),
  )

/** Время под карточку: своего названия у блока нет, он показывает карточку. */
export type NewTimeBlock = { cardId: string; startsAt: string; endsAt: string }

export const useCreateTimeBlock = () =>
  useCalendarChange((block: NewTimeBlock) =>
    sendJson('POST', '/api/calendar/time-blocks', block),
  )

/**
 * Перенос и растягивание блока по сетке. Пара границ уходит целиком, как и у события:
 * промежуточного состояния у блока нет.
 */
export const useMoveTimeBlock = () =>
  useCalendarChange(({ id, startsAt, endsAt }: { id: string; startsAt: string; endsAt: string }) =>
    sendJson('PATCH', `/api/calendar/time-blocks/${id}`, { startsAt, endsAt }),
  )

/** Зеркало блока в Google: календарь показа либо `null` — убрать зеркало. */
export const useMirrorTimeBlock = (id: string) =>
  useCalendarChange((calendarId: string | null) =>
    sendJson('PATCH', `/api/calendar/time-blocks/${id}`, { calendarId }),
  )

export const useRemoveTimeBlock = () =>
  useCalendarChange((id: string) => sendJson('DELETE', `/api/calendar/time-blocks/${id}`))

export const useRemoveEvent = () =>
  useCalendarChange((id: string) => sendJson('DELETE', `/api/calendar/events/${id}`))

/**
 * Новая задача: список, название и день выделения. Часы внутри дня необязательны — без
 * них задача уходит полосой наверх, с ними встаёт блоком в сетку (ADR-015).
 */
export type NewTask = {
  taskListId: string
  title: string
  notes?: string
  due: string
  slot?: TaskSlot
  repeat?: RepeatRule
}

export const useCreateTask = () =>
  useCalendarChange((draft: NewTask) => sendJson('POST', '/api/calendar/tasks', draft))

export const useSetTaskRepeat = (id: string) =>
  useCalendarChange((repeat: RepeatRule | null) =>
    sendJson<{ taskId: string }>('PUT', `/api/calendar/tasks/${id}/repeat`, { repeat }),
  )

/** Правка задачи Google полями панели: уходит только то, что действительно правили. */
export type TaskEdit = {
  title?: string
  notes?: string
  due?: string | null
  slot?: TaskSlot
  completed?: boolean
}

export const useEditTask = (id: string) =>
  useCalendarChange((changes: TaskEdit) =>
    sendJson<TaskWriteResult>('PATCH', `/api/calendar/tasks/${id}`, changes),
  )

/** Перенос задачи по полосе: у задачи без времени есть только день — инвариант 3. */
export const useSetTaskDue = () =>
  useCalendarChange(({ id, due }: { id: string; due: string }) =>
    sendJson<TaskWriteResult>('PATCH', `/api/calendar/tasks/${id}`, { due }),
  )

/**
 * Перенос и растягивание задачи по сетке: день уезжает в Google сроком, часы остаются
 * у нас. Уходят они одним `PATCH`, чтобы день и часы не разъехались.
 */
export const useSetTaskSlot = () =>
  useCalendarChange(({ id, due, slot }: { id: string; due: string; slot: TaskSlot }) =>
    sendJson<TaskWriteResult>('PATCH', `/api/calendar/tasks/${id}`, { due, slot }),
  )

/**
 * Смена типа: событие заводится задачей в выбранном списке, задача — событием в выбранном
 * календаре, прежняя запись стирается. Прежний идентификатор после этого мёртв, и панель
 * приходится открывать заново.
 */
export const useEventToTask = (eventId: string) =>
  useCalendarChange((taskListId: string) =>
    sendJson<{ taskId: string }>('POST', `/api/calendar/events/${eventId}/convert`, { taskListId }),
  )

export const useTaskToEvent = (taskId: string) =>
  useCalendarChange((calendarId: string) =>
    sendJson<{ eventId: string }>('POST', `/api/calendar/tasks/${taskId}/convert`, { calendarId }),
  )

/**
 * Отметка выполнения с полосы. Тот же `PATCH`, что и из панели: чекбокс на сетке и
 * чекбокс в панели — два входа в одну запись.
 */
export const useSetTaskDone = () =>
  useCalendarChange(({ id, completed }: { id: string; completed: boolean }) =>
    sendJson<TaskWriteResult>('PATCH', `/api/calendar/tasks/${id}`, { completed }),
  )
