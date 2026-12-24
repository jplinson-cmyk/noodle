import type { z } from 'zod'
import type { ItemForm, itemForm } from '../../../shared/gradebook.ts'
import { newItem } from '../../../shared/gradebook.ts'
import { categoryOptions, type Display } from '../../../shared/grades.ts'
import type { Course } from '../../core/activities.ts'
import { inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, missing } from '../../core/errors.ts'
import * as gradebook from '../../core/gradebook.ts'
import { time } from '../../core/time.ts'

import { managedCourse, markedCourse } from './course.ts'

/** What teachers do with a column: its settings, hiding, locking and deleting. Categories are hidden and locked here too. */

/** The dialog of an item. Without an id it is a new one. */
export async function itemDialog(ctx: PersonContext, courseId: number, itemId: number | null) {
  const course = await managedCourse(ctx, courseId)
  const item = itemId === null ? null : await gradebook.findItem(ctx, itemId, course.id)
  return {
    /** Its name and grade type come from the activity. */
    ofActivity: item !== null && item.activity_id !== null,
    scales: (await gradebook.scalesFor(ctx, course.id)).map(({ id, name, words }) => ({ id, name, words: words as string[] })),
    categories: categoryOptions(await gradebook.tree(ctx, course.id)),
    form: item === null ? newItem : await formOf(ctx, item),
  }
}

async function formOf(ctx: PersonContext, item: gradebook.Item): Promise<ItemForm> {
  const { type, scale_id, min_points, max_points, pass_points, weight, extra_credit, category_id, decimals, is_visible, locked } = item
  return {
    title: gradebook.itemTitle(item),
    info: item.info ?? '',
    id_number: item.id_number ?? '',
    type: type as ItemForm['type'],
    display: item.display as Display | null,
    hidden_until: (await time.forInput(ctx, item.hidden_until)) || null,
    lock_after: (await time.forInput(ctx, item.lock_after)) || null,
    ...{ scale_id, min_points, max_points, pass_points, weight, extra_credit, category_id, decimals, is_visible, locked },
  }
}

export async function saveItem(ctx: PersonContext, courseId: number, itemId: number | null, form: z.infer<typeof itemForm>): Promise<void> {
  const course = await managedCourse(ctx, courseId)
  const item = itemId === null ? null : await gradebook.findItem(ctx, itemId, course.id)
  const { title, type, scale_id, min_points, ...rest } = form
  const data: gradebook.ItemData = {
    ...rest,
    info: rest.info || null,
    id_number: rest.id_number || null,
    hidden_until: rest.is_visible ? null : await time.toUtc(ctx, rest.hidden_until, 'hidden_until'),
    lock_after: await time.toUtc(ctx, rest.lock_after, 'lock_after'),
  }
  // The activity decides these.
  if (item?.activity_id == null) Object.assign(data, { title, type, scale_id, min_points: min_points ?? 0 })

  await inTransaction(ctx, async (ctx) => {
    const saved = item ? await gradebook.updateItem(ctx, item, data) : await gradebook.addManualItem(ctx, course.id, data)
    // The maximum of a scale is only known now.
    if ((saved.pass_points ?? 0) > saved.max_points) fieldErrors({ pass_points: 'The pass mark cannot be more than the maximum.' })
  })
}

/** Only manual items: the others go when their activity is deleted. */
export async function deleteItem(ctx: PersonContext, courseId: number, itemId: number): Promise<void> {
  const course = await managedCourse(ctx, courseId)
  const item = await gradebook.findItem(ctx, itemId, course.id)
  if (item.activity_id !== null) missing()
  await gradebook.deleteItem(ctx, item)
}

/** The course total is no category of its own. */
export async function categoryIn(ctx: PersonContext, course: Course, id: number): Promise<gradebook.GradeCategory> {
  const category = await gradebook.findCategory(ctx, id, course.id)
  return category.parent_id === null ? missing() : category
}

/** An item or a category by the key of its row. */
export async function thing(ctx: PersonContext, course: Course, key: string): Promise<Exclude<gradebook.Thing, { kind: 'grade' }>> {
  const [kind, id] = key.split('-')
  return kind === 'item' ? { kind, node: await gradebook.findItem(ctx, Number(id), course.id) } : { kind: 'category', node: await categoryIn(ctx, course, Number(id)) }
}

/** Whether students see the marks of this item, or of everything in this category. */
export async function release(ctx: PersonContext, { courseId, key, on }: { courseId: number; key: string; on: boolean }): Promise<void> {
  const what = await thing(ctx, await managedCourse(ctx, courseId), key)
  await gradebook.hide(ctx, what, !on)
}

export async function lock(ctx: PersonContext, { courseId, key, on }: { courseId: number; key: string; on: boolean }): Promise<void> {
  const what = await thing(ctx, await managedCourse(ctx, courseId), key)
  await gradebook.lock(ctx, what, on)
}

/** Everybody the reader sees in the table, or one group of them. Answers how many had no mark. */
export async function fillZeros(ctx: PersonContext, { courseId, itemId, group }: { courseId: number; itemId: number; group: number | null }): Promise<number> {
  const course = await markedCourse(ctx, courseId)
  const item = await gradebook.findItem(ctx, itemId, course.id)
  if (item.type !== 'value') missing()
  if (gradebook.isLocked(item)) fieldErrors({ points: 'This item is locked. Unlock it to change its grades.' })
  return gradebook.fillZeros(ctx, item, course, await gradebook.studentsWhere(ctx, course, 'users.id', group))
}
