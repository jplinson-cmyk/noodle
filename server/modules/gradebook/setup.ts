import type { z } from 'zod'
import { type CategoryForm, type categoryForm, newCategory, type weightsForm } from '../../../shared/gradebook.ts'
import { AGGREGATIONS, type Aggregation, categoryOptions, type Display, takesPoints, totals, treeRows, weights } from '../../../shared/grades.ts'
import { activityTypeOf } from '../../core/activities.ts'
import { inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors } from '../../core/errors.ts'
import * as gradebook from '../../core/gradebook.ts'
import { oneOf } from '../../core/standing.ts'
import { time } from '../../core/time.ts'
import { managedCourse } from './course.ts'
import { categoryIn, thing } from './items.ts'
import { itemsIn, totalId, totalTitle } from './table.ts'

/** The tree of categories and items, their weights, and how each category adds up. */

export async function setup(ctx: PersonContext, courseId: number) {
  const course = await managedCourse(ctx, courseId)
  const tree = await gradebook.tree(ctx, course.id)
  const computed = weights(tree)
  const maximums = totals(tree, {}).categories
  const scales = await scaleNames(ctx, itemsIn(tree))
  // The category around each row, the course total at the start.
  const around = [tree.root]

  return {
    options: categoryOptions(tree),
    rows: treeRows(tree).map((row) => {
      if (row.kind === 'total') {
        around.pop()
        const { node } = row
        const method = AGGREGATIONS[node.aggregation as Aggregation]
        const max = maximums[totalId(tree, node)]?.max ?? (node.aggregation === 'natural' ? 0 : node.max_points)
        return {
          kind: row.kind,
          key: `total-${totalId(tree, node)}`,
          id: totalId(tree, node),
          depth: row.depth,
          title: totalTitle(tree, node),
          method: method.label,
          maximum: max.toFixed(2),
        }
      }
      const parent = around.at(-1) ?? tree.root
      const key = `${row.kind}-${row.node.id}`
      const { allowsExtraCredit, usesWeights } = AGGREGATIONS[parent.aggregation as Aggregation]
      const same = {
        key,
        id: row.node.id,
        depth: row.depth,
        isReleased: row.node.is_visible,
        hiddenUntil: row.node.hidden_until,
        isExtra: row.node.extra_credit && allowsExtraCredit,
        /** What a teacher typed. Null: worked out. */
        weight: row.node.weight,
        takesWeight: usesWeights && (row.kind === 'category' || takesPoints(row.node)),
        /** A percentage, where it says something. */
        computed: usesWeights || parent.aggregation === 'simple_weighted' ? (computed[key] ?? null) : null,
      }
      if (row.kind === 'category') {
        around.push(row.node)
        return { ...same, kind: row.kind, title: row.node.name ?? '', isLocked: row.node.locked }
      }
      const { node } = row
      const type = node.activity && activityTypeOf(node.activity)
      return {
        ...same,
        kind: row.kind,
        title: gradebook.itemTitle(node),
        isLocked: gradebook.isLocked(node),
        info: node.info,
        activity: node.activity && type ? { id: node.activity.id, icon: type.icon, category: type.category } : null,
        maximum: !takesPoints(node) ? '–' : node.type === 'scale' ? (scales.get(node.scale_id ?? 0) ?? '') : node.max_points.toFixed(2),
      }
    }),
  }
}

/** Also of scales that were deleted. */
async function scaleNames(ctx: PersonContext, items: gradebook.Item[]): Promise<Map<number, string>> {
  const ids = items.flatMap((item) => item.scale_id ?? [])
  const rows = ids.length === 0 ? [] : await ctx.db.selectFrom('scales').select(['id', 'name']).where('id', '=', oneOf(ids)).execute()
  return new Map(rows.map((row) => [row.id, row.name]))
}

/** Only the weights that are not the same any more. Rows that are gone by now fall away. */
export async function saveWeights(ctx: PersonContext, courseId: number, { weights: typed }: z.infer<typeof weightsForm>): Promise<void> {
  const course = await managedCourse(ctx, courseId)
  await inTransaction(ctx, async (ctx) => {
    for (const row of treeRows(await gradebook.tree(ctx, course.id))) {
      const weight = row.kind === 'total' ? undefined : typed[`${row.kind}-${row.node.id}`]
      if (weight === undefined || weight === row.node.weight) continue
      if (row.kind === 'item') await gradebook.updateItem(ctx, row.node, { weight })
      else await gradebook.saveCategory(ctx, course.id, { weight }, row.node)
    }
  })
}

/** One place up (-1) or down (1) among the rows of the same category. */
export async function step(ctx: PersonContext, { courseId, key, by }: { courseId: number; key: string; by: 1 | -1 }): Promise<void> {
  const course = await managedCourse(ctx, courseId)
  const what = await thing(ctx, course, key)
  const tree = await gradebook.tree(ctx, course.id)
  const parentId = what.kind === 'item' ? what.node.category_id : what.node.parent_id === tree.root.id ? null : what.node.parent_id
  const siblings = tree.inside[parentId ?? 0] ?? []
  const place = siblings.findIndex((one) => one.kind === what.kind && one.node.id === what.node.id)
  await gradebook.move(ctx, what, parentId, Math.max(0, place + by))
}

/** Null: directly in the course. */
export async function moveTo(ctx: PersonContext, courseId: number, keys: string[], categoryId: number | null): Promise<void> {
  const course = await managedCourse(ctx, courseId)
  if (keys.length === 0) fieldErrors({ moveTo: 'Tick the rows to move first.' })
  const into = categoryId === null ? null : (await categoryIn(ctx, course, categoryId)).id
  await inTransaction(ctx, async (ctx) => {
    for (const key of keys) {
      const what = await thing(ctx, course, key)
      if (what.kind === 'category' && into !== null && isInside(await gradebook.tree(ctx, course.id), what.node, into))
        fieldErrors({ moveTo: 'A category cannot go inside itself.' })
      await gradebook.move(ctx, what, into)
    }
  })
}

/** Whether this id is the category itself, or in it at any depth. */
const isInside = (tree: gradebook.GradeTree, category: gradebook.GradeCategory, id: number): boolean =>
  category.id === id || treeRows(tree, category).some((row) => row.kind === 'category' && row.node.id === id)

/** Without an id it is a new category; 0 is the course total. */
export async function categoryDialog(ctx: PersonContext, courseId: number, categoryId: number | null) {
  const course = await managedCourse(ctx, courseId)
  const tree = await gradebook.tree(ctx, course.id)
  const category = categoryId === null ? null : categoryId === 0 ? tree.root : await categoryIn(ctx, course, categoryId)
  return { parents: categoryOptions(tree, category?.id), form: category === null ? newCategory : await formOf(ctx, tree, category) }
}

async function formOf(ctx: PersonContext, tree: gradebook.GradeTree, category: gradebook.GradeCategory): Promise<CategoryForm> {
  const { exclude_empty, drop_lowest, keep_highest, min_points, max_points, pass_points, weight, extra_credit, decimals, is_visible, locked, hides_partial_total } = category
  return {
    isTotal: category.id === tree.root.id,
    name: category.name ?? '',
    parent_id: category.parent_id === tree.root.id ? null : category.parent_id,
    aggregation: category.aggregation as Aggregation,
    display: category.display as Display | null,
    hidden_until: (await time.forInput(ctx, category.hidden_until)) || null,
    ...{ exclude_empty, drop_lowest, keep_highest, min_points, max_points, pass_points, weight, extra_credit, decimals, is_visible, locked, hides_partial_total },
  }
}

export async function saveCategory(ctx: PersonContext, courseId: number, categoryId: number | null, form: z.infer<typeof categoryForm>): Promise<void> {
  const course = await managedCourse(ctx, courseId)
  const isTotal = categoryId === 0
  const { isTotal: _, min_points, ...rest } = form
  if (!isTotal && rest.name === '') fieldErrors({ name: 'Enter a name.' })
  const category = categoryId === null || isTotal ? null : await categoryIn(ctx, course, categoryId)
  if (category && rest.parent_id !== null && isInside(await gradebook.tree(ctx, course.id), category, rest.parent_id)) {
    fieldErrors({ parent_id: 'A category cannot go inside itself.' })
  }
  const hidden_until = rest.is_visible ? null : await time.toUtc(ctx, rest.hidden_until, 'hidden_until')
  await gradebook.saveCategory(ctx, course.id, { ...rest, min_points: min_points ?? 0, hidden_until }, isTotal ? { id: 0 } : category)
}

/** What is inside moves up. */
export async function deleteCategory(ctx: PersonContext, courseId: number, categoryId: number): Promise<void> {
  const course = await managedCourse(ctx, courseId)
  await gradebook.deleteCategory(ctx, await categoryIn(ctx, course, categoryId))
}
