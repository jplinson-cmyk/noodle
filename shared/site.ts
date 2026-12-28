import { z } from 'zod'

const text = z.string().trim().max(255).default('')

/** What the page "Logs" and its file can be narrowed to. from and to are days in the zone of the reader; what is no date does not count. */
export const logFilters = z.object({ person: text, course: text, event: text, from: text, to: text })
export type LogFilters = z.output<typeof logFilters>
