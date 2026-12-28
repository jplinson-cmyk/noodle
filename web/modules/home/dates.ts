/** Days as the server sends them, "2026-02-04", in words. A day has no time zone, so none may move it. */

const format = (options: Intl.DateTimeFormatOptions) => {
  const words = new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' })
  return (day: string) => words.format(new Date(`${day}T00:00:00Z`))
}

export const weekday = format({ weekday: 'long' })
export const shortWeekday = format({ weekday: 'short' })
export const monthName = format({ month: 'long' })
/** "February 2026" */
export const monthAndYear = format({ month: 'long', year: 'numeric' })
/** "4 February" */
export const dayAndMonth = format({ day: 'numeric', month: 'long' })
/** "4 Feb" */
export const shortDay = format({ day: 'numeric', month: 'short' })
/** "4 February 2026" */
export const wholeDate = format({ day: 'numeric', month: 'long', year: 'numeric' })
/** "Wednesday, 4 February 2026" */
export const longDay = (day: string): string => `${weekday(day)}, ${wholeDate(day)}`

export const numberOf = (day: string): number => Number(day.slice(8))
export const isSameMonth = (one: string, other: string): boolean => one.slice(0, 7) === other.slice(0, 7)
