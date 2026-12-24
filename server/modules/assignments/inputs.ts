import { z } from 'zod'
import { filterSchema, markFields, sortColumns, workflowStates } from '../../../shared/assignments.ts'
import { upload } from '../../../shared/files.ts'

/** What more than one procedure or service takes. */

const id = z.number().int().positive()

/** Which students of an assignment: those of one group, or everyone the reader may see. left: also those who left the course. */
export const scopeSchema = z.object({ activityId: id, group: id.nullable(), left: z.boolean() })

const letter = z.string().regex(/^[A-Z]?$/)

/** What stands in the address of the list. Whoever changes it by hand gets the normal list. */
export const listSchema = scopeSchema.extend({
  show: filterSchema.catch('all'),
  /** A user id, "none", or empty for every marker. */
  allocated: z
    .string()
    .regex(/^(none|\d{1,15})?$/)
    .catch(''),
  first: letter.catch(''),
  last: letter.catch(''),
  sort: z.enum(sortColumns).catch('name'),
  dir: z.enum(['asc', 'desc']).catch('asc'),
  page: z.number().int().positive().catch(1),
  /** Null for all of them. */
  perPage: z
    .union([z.literal(10), z.literal(20), z.literal(50), z.literal(100)])
    .nullable()
    .catch(10),
})

const keys = z.array(z.string().max(20)).max(10_000)

export const actionSchema = scopeSchema
  .extend({
    /** Null for everyone in this scope. */
    keys: keys.nullable(),
    action: z.discriminatedUnion('do', [
      z.object({ do: z.enum(['lock', 'unlock', 'draft']) }),
      z.object({ do: z.literal('state'), state: z.enum(workflowStates) }),
      z.object({ do: z.literal('marker'), markerId: id.nullable() }),
    ]),
  })
  .refine(({ keys, action }) => keys !== null || action.do === 'lock' || action.do === 'unlock', 'Choose the students.')

export const extensionSchema = scopeSchema.extend({ keys, until: z.string().nullable() })
export const typedSchema = scopeSchema.extend({
  typed: z.record(z.string().max(20), z.object({ points: z.string().max(100), feedback: z.string().max(200_000), print: z.string().max(100) })),
})
export const worksheetSchema = scopeSchema.extend({ upload })

/** One student in the grader: by the version of their work, or by their key in the list when they sent nothing. */
export const targetSchema = z.union([z.object({ submissionId: id }), z.object({ activityId: id, key: z.string().max(20) })])

export const markSchema = markFields.extend({ target: targetSchema })
