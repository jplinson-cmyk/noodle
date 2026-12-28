import type { Context } from '../../core/context.ts'
import { time } from '../../core/time.ts'

/** Days on the clock of the person who asks. A day travels as "2026-02-04". */

export type Day = Temporal.PlainDate

export const dayOf = (at: Date, zone: string): Day => Temporal.Instant.fromEpochMilliseconds(at.getTime()).toZonedDateTimeISO(zone).toPlainDate()

/** The moment this day begins. */
export const startOf = (day: Day, zone: string): Date => new Date(day.toZonedDateTime(zone).epochMilliseconds)

/** Its last moment. */
export const endOf = (day: Day, zone: string): Date => new Date(startOf(day.add({ days: 1 }), zone).getTime() - 1)

/** Null for anything that is no day from 2000 to 2099, such as what somebody typed in the address. */
export function readDay(text: string): Day | null {
  try {
    return /^20\d\d-\d\d-\d\d$/.test(text) ? Temporal.PlainDate.from(text) : null
  } catch {
    return null
  }
}

export const isAfter = (day: Day, other: Day): boolean => Temporal.PlainDate.compare(day, other) > 0

/** firstDay: 0 for Sunday to 6. */
export const startOfWeek = (day: Day, firstDay: number): Day => day.subtract({ days: (day.dayOfWeek - firstDay + 7) % 7 })

/** Every day from the first to the last, in weeks. */
export function weeksOf(first: Day, last: Day): string[][] {
  const weeks: string[][] = []
  for (let day = first; !isAfter(day, last); day = day.add({ days: 7 })) weeks.push(Array.from({ length: 7 }, (_, i) => day.add({ days: i }).toString()))
  return weeks
}

export async function startOfToday(ctx: Context): Promise<Date> {
  const zone = await time.zoneOf(ctx)
  return startOf(dayOf(new Date(), zone), zone)
}
