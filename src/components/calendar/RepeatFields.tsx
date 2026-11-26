'use client'

import { useId, useState } from 'react'
import { Failure } from '@/components/board/Failure'
import { shortDayLabel } from '@/lib/calendar-grid'
import { firstRepeatDay, weekdayOf, WEEKDAYS, type RepeatRule } from '@/lib/calendar-repeat'

const LABELS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']

export function repeatLabel(rule: RepeatRule) {
  return rule.frequency === 'daily'
    ? 'Каждый день'
    : WEEKDAYS.flatMap((day, index) => (rule.days.includes(day) ? [LABELS[index]] : [])).join(', ')
}

export function repeatIsReady(value: RepeatRule | null) {
  return value?.frequency !== 'weekly' || value.days.length > 0
}

export function RepeatFields({
  value,
  onChange,
  day,
  task = false,
  fromNextDay,
}: {
  value: RepeatRule | null
  onChange: (rule: RepeatRule | null) => void
  day: string
  task?: boolean
  fromNextDay?: string
}) {
  const id = useId()
  const start = fromNextDay ?? day
  const ready = repeatIsReady(value)
  const first = value && ready ? firstRepeatDay(start, value) : null

  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs text-fog-dim">Повтор</label>
      <select
        id={id}
        value={value?.frequency ?? 'none'}
        onChange={(event) => {
          const frequency = event.target.value
          if (frequency === 'daily') onChange({ frequency })
          else if (frequency === 'weekly') onChange({ frequency, days: [weekdayOf(day)] })
          else onChange(null)
        }}
        className="field w-full px-2 py-1.5 text-sm"
      >
        <option value="none">Не повторять</option>
        <option value="daily">Каждый день</option>
        <option value="weekly">По дням недели</option>
      </select>
      {value?.frequency === 'weekly' ? (
        <div role="group" aria-label="Дни недели" className="mt-2 flex flex-wrap gap-1">
          {WEEKDAYS.map((day, index) => {
            const selected = value.days.includes(day)
            return (
              <button
                key={day}
                type="button"
                aria-pressed={selected}
                className={`rounded-md border px-2 py-1 text-xs ${
                  selected ? 'border-accent-line bg-accent-wash text-accent' : 'border-hair text-fog-muted'
                }`}
                onClick={() => onChange({
                  frequency: 'weekly',
                  days: selected
                    ? value.days.filter((one) => one !== day)
                    : [...value.days, day],
                })}
              >
                {LABELS[index]}
              </button>
            )
          })}
        </div>
      ) : null}
      {first && first !== day ? (
        <p className="mt-1.5 text-xs text-fog-dim">
          {fromNextDay ? 'Следующее вхождение' : 'Первое вхождение'} — {shortDayLabel(first)}
        </p>
      ) : null}
      {task && value ? (
        <p className="mt-1.5 text-xs text-fog-dim">Повторяющиеся вхождения появятся только в WorkFlow</p>
      ) : null}
    </div>
  )
}

export function RepeatEditor({
  day,
  fromNextDay,
  pending,
  error,
  onSave,
}: {
  day: string
  fromNextDay?: string
  pending: boolean
  error: Error | null
  onSave: (rule: RepeatRule) => void
}) {
  const [value, setValue] = useState<RepeatRule | null>(null)
  const ready = value !== null && repeatIsReady(value)

  return (
    <section>
      <RepeatFields
        value={value}
        onChange={setValue}
        day={day}
        task={Boolean(fromNextDay)}
        fromNextDay={fromNextDay}
      />
      {value ? (
        <button
          type="button"
          className="btn-quiet mt-2 px-2 py-1 text-sm"
          disabled={!ready || pending}
          onClick={() => ready && onSave(value)}
        >
          Включить повтор
        </button>
      ) : null}
      <Failure error={error} className="pt-2" />
    </section>
  )
}
