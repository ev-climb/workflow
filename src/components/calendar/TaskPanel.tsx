'use client'

import { useQuery } from '@tanstack/react-query'
import { Dialog } from 'radix-ui'
import { useEffect, useRef, useState } from 'react'
import { Failure } from '@/components/board/Failure'
import { addDays } from '@/lib/calendar-grid'
import { useEditTask, useSetTaskRepeat, useTaskToEvent, type TaskEdit } from '@/lib/calendar-mutations'
import { taskQuery } from '@/lib/calendar-query'
import type { CalendarTaskDetails, TaskSlot } from '@/server/services/google-tasks'
import { KindSection } from './KindSection'
import { RepeatEditor, repeatLabel } from './RepeatFields'

type Props = { taskId: string; title: string; onClose: () => void }

/**
 * Задача Google изнутри, по образцу панели события: поля записываются сами, при уходе
 * фокуса, и закрытие панели правку не теряет.
 *
 * Название известно заранее, с полосы: пока задача читается, у диалога есть имя.
 */
export function TaskPanel({ taskId, title, onClose }: Props) {
  const { data, error, isPending } = useQuery(taskQuery(taskId))
  const flush = useRef<() => void>(() => {})

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (open) return
        flush.current()
        onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px]" />
        <Dialog.Content className="surface-sheet fixed top-0 right-0 z-50 flex h-full w-112 max-w-[calc(100vw-3rem)] max-md:top-3 max-md:h-[calc(100%-0.75rem)] max-md:w-full max-md:max-w-none max-md:rounded-t-2xl max-md:rounded-bl-none max-md:border-t max-md:border-l-0 max-md:pb-[max(1.25rem,env(safe-area-inset-bottom))] flex-col overflow-y-auto rounded-l-2xl border-y-0 border-r-0 p-5 outline-none">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <Dialog.Title className="px-1.5 text-base leading-snug font-medium text-fog">
                {data?.title ?? title}
              </Dialog.Title>
              <Dialog.Description className="mt-1 truncate px-1.5 text-xs text-fog-dim">
                {data ? data.taskListTitle : 'Читаем задачу…'}
              </Dialog.Description>
            </div>
            <Dialog.Close
              aria-label="Закрыть панель"
              className="btn-quiet px-2 py-0.5 leading-none"
            >
              ✕
            </Dialog.Close>
          </div>

          {error ? (
            <p role="status" className="mt-6 text-sm text-alarm">
              Задача не прочиталась: {error.message}
            </p>
          ) : isPending ? null : (
            <TaskForm key={data.id} task={data} flush={flush} onClose={onClose} />
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

type Draft = { title: string; notes: string; due: string; startTime: string; endTime: string }

/** Время задаче, которая его только что получила: рабочий час, а не полночь. */
const FALLBACK_SLOT = { startTime: '09:00', endTime: '10:00' }

const EMPTY_SLOT = { startTime: '', endTime: '' }

function draftOf(task: CalendarTaskDetails): Draft {
  return {
    title: task.title ?? '',
    notes: task.notes ?? '',
    due: task.due,
    startTime: task.startTime ?? '',
    // поле времени 24:00 не принимает: полночь снизу показывается как 00:00, и обратно
    // её переводит `slotOf` — так же, как отрезок за полночь в окне создания
    endTime: task.endTime === '24:00' ? '00:00' : (task.endTime ?? ''),
  }
}

/**
 * Часы из полей. `undefined` — пара заполнена наполовину или вывернута: такую до сервера
 * не доводим, иначе правка одного поля упиралась бы в отказ. `null` — оба поля пусты,
 * это «без времени, полосой сверху».
 */
function slotOf(draft: Draft): TaskSlot | undefined {
  if (!draft.startTime && !draft.endTime) return null
  if (!draft.startTime || !draft.endTime) return undefined
  // поле времени 24:00 не принимает: полночь снизу приходит из него как 00:00
  const endTime = draft.endTime === '00:00' ? '24:00' : draft.endTime
  return endTime > draft.startTime ? { startTime: draft.startTime, endTime } : undefined
}

const slotPart = ({ startTime, endTime }: Draft) => ({ startTime, endTime })

const sameSlot = (a: Draft, b: Draft) => a.startTime === b.startTime && a.endTime === b.endTime

function TaskForm({
  task,
  flush,
  onClose,
}: {
  task: CalendarTaskDetails
  /** Дописать несохранённое перед закрытием панели: снятия фокуса при этом не будет. */
  flush: React.RefObject<() => void>
  onClose: () => void
}) {
  const [draft, setDraft] = useState(() => draftOf(task))
  const [gone, setGone] = useState(false)
  const edit = useEditTask(task.id)
  const toEvent = useTaskToEvent(task.id)
  const repeat = useSetTaskRepeat(task.id)

  // что уже записано: своя запись и правка, приехавшая из Google, двигают точку отсчёта
  const written = useRef(draft)
  useEffect(() => {
    written.current = draftOf(task)
  }, [task])

  function write(changes: TaskEdit) {
    // задачу, стёртую в Google из-под нас, правкой не воскрешаем
    edit.mutate(changes, {
      onSuccess: (result) => {
        if (result.goneInGoogle) setGone(true)
      },
    })
  }

  function save(current: Draft = draft) {
    const base = written.current
    const changes: TaskEdit = {}
    const slot = slotOf(current)
    if (current.title !== base.title) changes.title = current.title
    if (current.notes !== base.notes) changes.notes = current.notes
    // срок снимается пустым полем: у задачи без срока места на сетке нет, и она пропадёт
    if (current.due !== base.due) changes.due = current.due || null
    // снятый срок уносит часы за собой, и сервис делает это сам: поля идут за ним следом
    const dropped = changes.due === null
    if (dropped) setDraft({ ...current, ...EMPTY_SLOT })
    else if (slot !== undefined && !sameSlot(current, base)) changes.slot = slot
    if (Object.keys(changes).length === 0) return

    // полупустая пара времени остаётся неотправленной: точку отсчёта она не двигает
    written.current = dropped
      ? { ...current, ...EMPTY_SLOT }
      : changes.slot === undefined
        ? { ...current, ...slotPart(base) }
        : { ...current }
    write(changes)
  }

  useEffect(() => {
    flush.current = save
  })

  function field(key: keyof Draft) {
    return (value: string) => setDraft({ ...draft, [key]: value })
  }

  return (
    <div className="mt-6 flex flex-1 flex-col gap-5">
      <section>
        <label
          htmlFor="task-title"
          className="mb-1.5 block text-[11px] tracking-[0.14em] text-fog-faint uppercase"
        >
          Название
        </label>
        <input
          id="task-title"
          value={draft.title}
          onChange={(input) => field('title')(input.target.value)}
          onBlur={() => save()}
          onKeyDown={(key) => {
            if (key.key === 'Enter') key.currentTarget.blur()
          }}
          placeholder="Без названия"
          className="field w-full px-2 py-1.5 text-sm"
        />
      </section>

      <section>
        <label
          htmlFor="task-due"
          className="mb-1.5 block text-[11px] tracking-[0.14em] text-fog-faint uppercase"
        >
          Срок
        </label>
        <input
          id="task-due"
          type="date"
          value={draft.due}
          onChange={(input) => field('due')(input.target.value)}
          onBlur={() => save()}
          className="field px-2 py-1 text-sm"
        />
        <p className="mt-1.5 text-xs text-fog-faint">пустой срок убирает задачу с сетки</p>
      </section>

      <section>
        <h3 className="mb-1.5 text-[11px] tracking-[0.14em] text-fog-faint uppercase">Время</h3>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="time"
            aria-label="Начало"
            value={draft.startTime}
            onChange={(input) => field('startTime')(input.target.value)}
            onBlur={() => save()}
            className="field px-2 py-1 text-sm"
          />
          <span className="text-sm text-fog-dim">—</span>
          <input
            type="time"
            aria-label="Конец"
            value={draft.endTime}
            onChange={(input) => field('endTime')(input.target.value)}
            onBlur={() => save()}
            className="field px-2 py-1 text-sm"
          />
        </div>
        <label className="mt-2 flex w-fit items-center gap-2 text-sm text-fog-muted">
          <input
            type="checkbox"
            checked={!draft.startTime && !draft.endTime}
            onChange={(input) => {
              const next = { ...draft, ...(input.target.checked ? EMPTY_SLOT : FALLBACK_SLOT) }
              setDraft(next)
              save(next)
            }}
            className="size-3.5 shrink-0 accent-accent"
          />
          Без времени, полосой сверху
        </label>
        <p className="mt-1.5 text-xs text-fog-faint">
          часы живут только здесь: в Google у задачи есть день, но не время
        </p>
      </section>

      {task.repeat ? (
        <section>
          <p className="text-sm text-fog-muted">
            {task.repeat.stopped ? 'Повтор остановлен' : `Повтор · ${repeatLabel(task.repeat.rule)}`}
          </p>
          {!task.repeat.stopped ? (
            <button
              type="button"
              onClick={() => repeat.mutate(null)}
              disabled={repeat.isPending || edit.isPending}
              className="btn-quiet mt-2 px-2 py-1 text-sm"
            >
              Остановить повтор после этой задачи
            </button>
          ) : null}
          <Failure error={repeat.error} className="pt-2" />
        </section>
      ) : draft.due ? (
        <RepeatEditor
          day={draft.due}
          fromNextDay={addDays(draft.due, 1)}
          pending={repeat.isPending || edit.isPending}
          error={repeat.error}
          onSave={(rule) => repeat.mutate(rule)}
        />
      ) : null}

      <KindSection
        kind="task"
        pending={toEvent.isPending}
        error={toEvent.error}
        onConvert={(calendarId) => toEvent.mutate(calendarId, { onSuccess: onClose })}
      />

      <section>
        <label className="flex items-center gap-2 text-sm text-fog-muted">
          <input
            type="checkbox"
            checked={task.completed}
            onChange={(input) => write({ completed: input.target.checked })}
            className="size-4 accent-accent"
          />
          Выполнена
        </label>
      </section>

      <section>
        <label
          htmlFor="task-notes"
          className="mb-1.5 block text-[11px] tracking-[0.14em] text-fog-faint uppercase"
        >
          Заметки
        </label>
        <textarea
          id="task-notes"
          rows={6}
          value={draft.notes}
          onChange={(input) => field('notes')(input.target.value)}
          onBlur={() => save()}
          placeholder="Пусто"
          className="field w-full resize-y px-2 py-1.5 text-sm"
        />
      </section>

      <p role="status" className="min-h-4 text-xs text-fog-faint">
        {edit.isPending ? 'Записываем…' : 'Правка записывается сама'}
      </p>
      {gone ? (
        <p role="status" className="text-sm text-alarm">
          Задачу успели удалить в Google — правка не записана.
        </p>
      ) : null}
      <Failure error={edit.error} />

      {task.webViewLink ? (
        <div className="mt-auto border-t border-hair pt-4">
          <a
            href={task.webViewLink}
            target="_blank"
            rel="noreferrer"
            className="text-xs text-accent underline underline-offset-2 outline-none focus-visible:ring-1 focus-visible:ring-accent-line"
          >
            Открыть задачу в Google
          </a>
        </div>
      ) : null}
    </div>
  )
}
