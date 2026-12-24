import { type Clock, forInput, showTime } from '../../shared/time.ts'
import type { Context } from './context.ts'
import { fieldErrors } from './errors.ts'
import { preferences } from './preferences.ts'
import type { User } from './session.ts'
import { settings } from './settings.ts'

type Person = Pick<User, 'id' | 'timezone'> | null

async function zoneOf(ctx: Context, person: Person = ctx.user): Promise<string> {
  const site = await settings.get(ctx, 'timezone')
  return (await settings.get(ctx, 'force_timezone')) ? site : (person?.timezone ?? site)
}

async function clockOf(ctx: Context, person: Person = ctx.user): Promise<Clock> {
  return person && (await preferences.get(ctx, person.id, 'calendar.time_format', 'default')) === '12' ? '12' : '24'
}

/** Times are stored in UTC, and typed and shown in the person's own time zone. The person is the one who asks unless another is given. */
export const time = {
  zoneOf,
  clockOf,

  /** From a date field ("2026-02-04") or a date and time field ("2026-02-04T17:05"). `field` is where the form says that it is no date. */
  async toUtc<Text extends string | null | undefined>(ctx: Context, local: Text, field = 'date', person: Person = ctx.user): Promise<Text extends string ? Date : Date | null> {
    if (!local) return null as never
    const zone = await zoneOf(ctx, person)
    try {
      // PostgreSQL has no year 0.
      if (!/^(?!0000)\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d)?)?$/.test(local)) throw new RangeError()
      return new Date(Temporal.PlainDateTime.from(local).toZonedDateTime(zone).epochMilliseconds) as never
    } catch (error) {
      if (error instanceof RangeError) fieldErrors({ [field]: 'This is not a date.' })
      throw error
    }
  },

  async forInput(ctx: Context, moment: Date | null, person: Person = ctx.user): Promise<string> {
    return moment ? forInput(moment, await zoneOf(ctx, person)) : ''
  },

  /** "4 Feb 2026, 17:05 GMT+8", or nothing. */
  async show(ctx: Context, moment: Date | null, person: Person = ctx.user): Promise<string> {
    return moment ? showTime(moment, await zoneOf(ctx, person), await clockOf(ctx, person)) : ''
  },
}
