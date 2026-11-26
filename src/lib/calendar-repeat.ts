import { addDays, utcOf } from './calendar-grid.ts'

export const WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const
export type Weekday = (typeof WEEKDAYS)[number]

export type RepeatRule = { frequency: 'daily' } | { frequency: 'weekly'; days: Weekday[] }

export function weekdayOf(day: string): Weekday {
  return WEEKDAYS[(utcOf(day).getUTCDay() + 6) % 7]
}

export function firstRepeatDay(start: string, rule: RepeatRule): string {
  if (rule.frequency === 'daily') return start
  for (let offset = 0; offset < 7; offset += 1) {
    const day = addDays(start, offset)
    if (rule.days.includes(weekdayOf(day))) return day
  }
  return start
}
