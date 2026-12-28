import { readFile } from 'node:fs/promises'
import type { ImportForm } from '../../../shared/home.ts'
import { type CalendarSubscription, importCalendar, removeCalendar, updateCalendar } from '../../core/calendar.ts'
import type { PersonContext } from '../../core/context.ts'
import { found, refuse } from '../../core/errors.ts'
import { onDisk, opened } from '../../core/files.ts'
import { ofFile } from '../../core/text.ts'
import { findCourse } from '../../rights/facts.ts'
import { allow, managesSite, calendarEvent as rights } from '../../rights/index.ts'
import { staffCourses } from './calendar.ts'

/** Calendars this person brought in from elsewhere. Only their own are listed or changed. */

export async function importedCalendars(ctx: PersonContext) {
  const [calendars, courses] = await Promise.all([
    ctx.db
      .selectFrom('calendar_subscriptions')
      .leftJoin('courses', 'courses.id', 'calendar_subscriptions.course_id')
      .select((eb) => [
        'calendar_subscriptions.id',
        'calendar_subscriptions.name',
        'calendar_subscriptions.type',
        'calendar_subscriptions.interval_minutes',
        'calendar_subscriptions.last_synced_at',
        'calendar_subscriptions.url',
        'courses.title as course',
        eb.selectFrom('calendar_events').whereRef('subscription_id', '=', 'calendar_subscriptions.id').select(eb.fn.countAll<number>().as('n')).as('events'),
      ])
      .where('calendar_subscriptions.user_id', '=', ctx.user.id)
      .orderBy('calendar_subscriptions.name')
      .orderBy('calendar_subscriptions.id')
      .execute(),
    staffCourses(ctx),
  ])
  return {
    // An address can hold a key, and the list has no use for it.
    calendars: calendars.map(({ url, events, ...calendar }) => ({ ...calendar, events: Number(events), hasAddress: url !== null })),
    courses,
    managesSite: managesSite(ctx.user),
  }
}

const own = async (ctx: PersonContext, id: number): Promise<CalendarSubscription> =>
  found(await ctx.db.selectFrom('calendar_subscriptions').selectAll().where('id', '=', id).where('user_id', '=', ctx.user.id).executeTakeFirst())

const mayAdd = async (ctx: PersonContext, type: string, courseId: number | null): Promise<void> =>
  allow(await rights.create(ctx, type, courseId === null ? null : await findCourse(ctx, courseId)))

export async function addCalendar(ctx: PersonContext, form: ImportForm): Promise<void> {
  const { name, type, from } = form
  const course_id = type === 'course' ? form.course_id : null
  await mayAdd(ctx, type, course_id)
  if (from === 'url') {
    await importCalendar(ctx, { name, type, course_id, url: form.source, interval_minutes: Number(form.interval) })
    return
  }
  const { path } = await opened(ctx, form.file ?? '', { only: ['ics', 'ical'], maxKb: 2048, field: 'file' })
  await importCalendar(ctx, { name, type, course_id, url: null, interval_minutes: 0 }, ofFile(await readFile(onDisk(path))))
}

export async function fetchCalendar(ctx: PersonContext, id: number): Promise<void> {
  const calendar = await own(ctx, id)
  if (calendar.url === null) refuse('This calendar came from a file. Import the new file instead.')
  await mayAdd(ctx, calendar.type, calendar.course_id)
  await updateCalendar(ctx, calendar)
}

export const dropCalendar = async (ctx: PersonContext, id: number): Promise<void> => removeCalendar(ctx, await own(ctx, id))
