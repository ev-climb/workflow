import { and, eq, gt, isNull, ne, sql } from 'drizzle-orm'
import { addDays } from '../../lib/calendar-grid.ts'
import { firstRepeatDay, type RepeatRule } from '../../lib/calendar-repeat.ts'
import { db, type Tx } from '../db/client.ts'
import { googleTaskLists, googleTasks, taskRepeatSeries } from '../db/schema.ts'
import { publishCalendarChanged } from './board-events.ts'
import { InvalidInputError, NotFoundError } from './errors.ts'

type SeriesDraft = Pick<
  typeof taskRepeatSeries.$inferInsert,
  'taskListId' | 'title' | 'notes' | 'startTime' | 'endTime' | 'startDay'
>

export async function createTaskSeries(tx: Tx, draft: SeriesDraft, rule: RepeatRule) {
  const [series] = await tx
    .insert(taskRepeatSeries)
    .values({ ...draft, weekdays: rule.frequency === 'weekly' ? rule.days : null })
    .returning()
  return series
}

export async function firstTaskOccurrence(
  tx: Tx,
  series: typeof taskRepeatSeries.$inferSelect,
  accountId: string,
  rule: RepeatRule,
) {
  const due = firstRepeatDay(series.startDay, rule)
  const [task] = await tx
    .insert(googleTasks)
    .values({
      accountId,
      taskListId: series.taskListId,
      title: series.title,
      notes: series.notes,
      startTime: series.startTime,
      endTime: series.endTime,
      repeatSeriesId: series.id,
      repeatDay: due,
      due,
    })
    .returning({ id: googleTasks.id })
  return task
}

/** Уникальный день в серии остаётся прежним при переносе или снятии срока. */
export async function ensureTaskOccurrences(from: string, to: string): Promise<void> {
  await db.execute(sql`
    with series as (
      select series.*, lists.account_id
      from task_repeat_series as series
      join google_task_lists as lists on lists.id = series.task_list_id
      where lists.deleted_at is null
        and series.start_day <= ${to}::date
        and (series.through_day is null or series.through_day >= ${from}::date)
      for share of series
    )
    insert into google_tasks (
      account_id, task_list_id, title, notes, start_time, end_time, repeat_series_id, repeat_day, due
    )
    select
      series.account_id, series.task_list_id, series.title, series.notes, series.start_time,
      series.end_time, series.id, occurrence.day::date, occurrence.day::date
    from series
    cross join lateral generate_series(
      greatest(series.start_day, ${from}::date)::timestamp,
      least(series.through_day, ${to}::date)::timestamp,
      interval '1 day'
    ) as occurrence(day)
    where (
      series.weekdays is null
      or (array['MO','TU','WE','TH','FR','SA','SU'])[extract(isodow from occurrence.day)::int]
        = any(series.weekdays)
    ) and not exists (
      select 1 from google_tasks as task
      where task.repeat_series_id = series.id and task.repeat_day = occurrence.day::date
    )
    order by series.id, occurrence.day
    on conflict (repeat_series_id, repeat_day) do nothing
  `)
}

export async function setTaskRepeat(id: string, rule: RepeatRule | null): Promise<{ taskId: string }> {
  await db.transaction(async (tx) => {
    const lookup = tx
      .select({ task: googleTasks, listDeletedAt: googleTaskLists.deletedAt })
      .from(googleTasks)
      .innerJoin(googleTaskLists, eq(googleTasks.taskListId, googleTaskLists.id))
      .where(and(eq(googleTasks.id, id), isNull(googleTasks.deletedAt)))
    const [task] = await (rule ? lookup.for('update', { of: googleTasks }) : lookup)
    if (!task || task.listDeletedAt) throw new NotFoundError(`задачи ${id} нет`)

    const { due, repeatDay, repeatSeriesId } = task.task
    if (rule) {
      if (repeatSeriesId) throw new InvalidInputError('у задачи уже есть серия')
      if (!due) throw new InvalidInputError('для повтора у задачи должен быть срок')
      const { taskListId, title, notes, startTime, endTime } = task.task
      const series = await createTaskSeries(
        tx,
        { taskListId, title, notes, startTime, endTime, startDay: addDays(due, 1) },
        rule,
      )
      await tx.update(googleTasks).set({ repeatSeriesId: series.id }).where(eq(googleTasks.id, id))
      return
    }

    if (!repeatSeriesId) throw new InvalidInputError('у задачи нет серии')
    const [series] = await tx
      .select()
      .from(taskRepeatSeries)
      .where(eq(taskRepeatSeries.id, repeatSeriesId))
      .for('update')
    const throughDay = repeatDay ?? addDays(series.startDay, -1)
    if (series.throughDay && series.throughDay <= throughDay) return

    await tx.update(taskRepeatSeries).set({ throughDay }).where(eq(taskRepeatSeries.id, series.id))
    const now = new Date()
    await tx
      .update(googleTasks)
      .set({ deletedAt: now, updatedAt: now })
      .where(and(
        eq(googleTasks.repeatSeriesId, series.id),
        gt(googleTasks.repeatDay, throughDay),
        ne(googleTasks.status, 'completed'),
        isNull(googleTasks.deletedAt),
      ))
  })

  publishCalendarChanged()
  return { taskId: id }
}
