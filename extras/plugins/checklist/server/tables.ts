import type { Generated, Kysely, Selectable } from 'kysely'
import type { Context } from '../../../../server/core/context.ts'
import type { DB } from '../../../../server/db/types.ts'
import type { Item } from '../shared/checklist.ts'

/** The program does not know the tables of a plugin, so they are described here, as migrations/ makes them. */
type Own = {
  checklist_lists: { activity_id: number; who_ticks: Generated<'student' | 'teacher' | 'both'>; created_at: Date | null; updated_at: Date | null }
  checklist_items: {
    id: Generated<number>
    activity_id: number
    text: string
    kind: Generated<Item['kind']>
    due_at: Date | null
    linked_activity_id: number | null
    position: Generated<number>
  }
  checklist_ticks: { id: Generated<number>; checklist_item_id: number; user_id: number; by_student: Date | null; by_teacher: Date | null; teacher_id: number | null }
}
export type ItemRow = Selectable<Own['checklist_items']>

/** ctx.db with the tables of this plugin beside those of the program. */
export const tables = (ctx: Context) => ctx.db as unknown as Kysely<DB & Own>
