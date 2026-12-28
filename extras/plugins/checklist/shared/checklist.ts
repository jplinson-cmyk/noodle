import { z } from 'zod'

/** The settings of a checklist, and what the browser sends when somebody ticks. */

export const mostItems = 100
export const kinds = { must: 'Must do', may: 'May do, optional', heading: 'Heading' } as const
export const whoTicks = {
  student: 'The student',
  teacher: 'The teacher, and the student only reads',
  both: 'Both, each their own tick, and the one of the teacher counts',
} as const

const id = z.number().int().min(0)
const keysOf = <Key extends string>(labels: Record<Key, string>) => z.enum(Object.keys(labels) as [Key, ...Key[]])

const item = z.object({
  id: id.nullable(),
  text: z.string().trim().max(500, 'Use at most 500 characters.'),
  kind: keysOf(kinds),
  due_at: z.string().max(30).nullable(),
  linked_activity_id: id.nullable(),
})
export type Item = z.infer<typeof item>
export const emptyItem: Item = { id: null, text: '', kind: 'must', due_at: null, linked_activity_id: null }

export const checklistSettings = z.object({
  items: z.array(item).max(mostItems, `Use at most ${mostItems} items.`),
  who_ticks: keysOf(whoTicks),
  /** Items with ticks that somebody took out, and said that the ticks can go. */
  removed: z.array(id).max(1000),
})
export type ChecklistSettings = z.infer<typeof checklistSettings>

export const ofList = z.object({ activityId: id })
export const ofStudent = ofList.extend({ userId: id })
export const tickForm = ofList.extend({ itemId: id, on: z.boolean() })
export const tickForStudentForm = tickForm.extend({ userId: id })
export const overviewInput = ofList.extend({ group: id.nullable(), page: z.number().int().min(1).max(100_000) })
/** Without an activity: a new list in this course. */
export const formInput = z.object({ courseId: id, activityId: id.nullable() })
