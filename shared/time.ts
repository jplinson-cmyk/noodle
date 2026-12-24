/** Used by the server for emails and files and by the browser on every page, so a time reads the same everywhere. */

export type Clock = '12' | '24'

const formats = new Map<string, Intl.DateTimeFormat>()

function parts(moment: Date, zone: string, options: Intl.DateTimeFormatOptions): Record<string, string> {
  const key = zone + JSON.stringify(options)
  let format = formats.get(key)
  if (!format) {
    format = new Intl.DateTimeFormat('en-GB', { ...options, timeZone: zone })
    formats.set(key, format)
  }
  return Object.fromEntries(format.formatToParts(moment).map(({ type, value }) => [type, value]))
}

/** "4 Feb 2026" */
export function showDay(moment: Date | string, zone: string): string {
  const { day, month, year } = parts(new Date(moment), zone, { day: 'numeric', month: 'short', year: 'numeric' })
  // The British short form is "Sept".
  return `${day} ${month?.slice(0, 3)} ${year}`
}

/** "17:05", or "5:05 PM" */
export function showClock(moment: Date | string, zone: string, clock: Clock = '24'): string {
  const { hour, minute, dayPeriod } = parts(new Date(moment), zone, { hour: clock === '12' ? 'numeric' : '2-digit', minute: '2-digit', hourCycle: clock === '12' ? 'h12' : 'h23' })
  return clock === '12' ? `${hour}:${minute} ${dayPeriod?.toUpperCase()}` : `${hour}:${minute}`
}

/** "4 Feb 2026, 17:05 GMT+8" */
export const showTime = (moment: Date | string, zone: string, clock: Clock = '24'): string =>
  `${showDay(moment, zone)}, ${showClock(moment, zone, clock)} ${parts(new Date(moment), zone, { timeZoneName: 'short' }).timeZoneName}`

/** The value of a field for date and time: "2026-02-04T17:05". */
export function forInput(moment: Date | string, zone: string): string {
  const { year, month, day, hour, minute } = parts(new Date(moment), zone, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  return `${year?.padStart(4, '0')}-${month}-${day}T${hour}:${minute}`
}

/** Every time zone this program knows, for lists of choices. */
export const timeZones = (): string[] => ['UTC', ...Intl.supportedValuesOf('timeZone').filter((zone) => zone !== 'UTC')]

export function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone })
    return !/^[+-]/.test(zone)
  } catch {
    return false
  }
}
