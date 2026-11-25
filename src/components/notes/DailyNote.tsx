'use client'

import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Failure } from '@/components/board/Failure'
import { moscowToday, shortDayLabel, weekdayLabel } from '@/lib/calendar-grid'
import { DAILY_TITLE } from '@/lib/notes'
import { dailyNoteQuery } from '@/lib/notes-query'
import { DailyStats } from './DailyStats'
import { NoteListEditor } from './NoteEditor'
import { NoteItems } from './NoteItems'
import { useFitHeight } from './use-fit-height'

export function DailyNote({ day: shown }: { day: string }) {
  const [editing, setEditing] = useState(false)
  const today = moscowToday()
  // будущий день ещё не наступил, отмечать в нём нечего: там виден сегодняшний список
  const day = shown < today ? shown : today
  const past = day < today
  const daily = useQuery(dailyNoteQuery(editing ? today : day))
  const fit = useFitHeight()
  const note = daily.data
  const total = note?.items.length ?? 0
  const done = note?.items.filter((item) => item.done).length ?? 0
  const complete = total > 0 && done === total

  return (
    <section
      aria-label={DAILY_TITLE}
      // Focus закреплён вне прокрутки заметок, поэтому длинный редактор прокручивается сам.
      className={`px-[18px] pt-3.5 ${editing ? 'min-h-0 overflow-y-auto' : ''}`}
    >
      <div
        style={fit.style}
        onTransitionEnd={fit.onTransitionEnd}
        className="surface-note surface-note-daily box-content p-[15px]"
      >
        <div ref={fit.inner} className="flex flex-col gap-3">
          <div className="flex items-center gap-1.5">
            <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
              <h2 className="text-[14.5px] font-semibold tracking-[-0.01em] text-fog">
                {DAILY_TITLE}
              </h2>
              {past ? (
                <span className="text-[11px] text-fog-dim">
                  {editing ? 'Состав на сегодня' : `${weekdayLabel(day)}, ${shortDayLabel(day)}`}
                </span>
              ) : null}
            </div>

            <button
              type="button"
              aria-label={editing ? undefined : `Редактировать ${DAILY_TITLE}`}
              title={editing ? undefined : `Редактировать ${DAILY_TITLE}`}
              onClick={() => setEditing(!editing)}
              className={`shrink-0 focus-visible:ring-1 focus-visible:ring-accent-line ${
                editing
                  ? 'btn-primary rounded-[11px] px-3 py-1.5 text-xs font-semibold'
                  : 'btn-quiet grid size-7 place-items-center p-0 text-fog-dim'
              }`}
            >
              {editing ? (
                'Готово'
              ) : (
                <svg
                  viewBox="0 0 24 24"
                  width="14"
                  height="14"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="m14 6 4 4M4 20l4.5-1 11-11a2.8 2.8 0 0 0-4-4l-11 11z" />
                </svg>
              )}
            </button>
            {editing ? null : (
              <>
                <DailyStats />
                {note ? (
                  <span
                    className={`shrink-0 font-mono text-[10px] tracking-[0.06em] tabular-nums ${
                      complete ? 'text-done' : 'text-fog-dim'
                    }`}
                  >
                    {done}/{total}
                  </span>
                ) : null}
              </>
            )}
          </div>

          {!note ? (
            daily.error ? (
              <Failure error={daily.error} />
            ) : (
              <p role="status" className="text-[13px] text-fog-dim">Загружаю…</p>
            )
          ) : editing ? (
            <NoteListEditor note={note} day={today} />
          ) : (
            <>
              {total ? (
                <div className={`note-progress ${complete ? 'note-progress-done' : ''}`}>
                  <span style={{ width: `${Math.round((done / total) * 100)}%` }} />
                </div>
              ) : (
                <p className="text-[13px] text-fog-dim">
                  {past ? 'В этот день пунктов ещё не было.' : 'Пока нет пунктов.'}
                </p>
              )}

              <NoteItems items={note.items} editing={false} day={day} />
            </>
          )}
        </div>
      </div>
    </section>
  )
}
