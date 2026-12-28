import { z } from 'zod'
import { restrictionSet } from './course.ts'

/** The name of a section or an activity, changed on the course page. */
export const nameInput = z.string().trim().max(200, 'Use at most 200 characters.')

/** The dialog "Section settings". Without a name the section goes by its default one, such as "Section 3". */
export const sectionInput = z.object({
  title: nameInput,
  summary: z.string().max(10_000, 'Use at most 10000 characters.').nullable(),
  availability: restrictionSet.nullish(),
})
