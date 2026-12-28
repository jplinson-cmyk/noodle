import { type Selectable, sql } from 'kysely'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { fieldErrors } from '../../core/errors.ts'
import type { DB } from '../../db/types.ts'
import { managesSite } from '../../rights/index.ts'
import { changeCourse } from './courses.ts'

/** Reads the category tree, and the only writer of categories. Callers ask for the right before they change anything. */

export type Category = Selectable<DB['categories']>
export type CategoryValues = Pick<Category, 'parent_id' | 'name' | 'idnumber' | 'description'>
export type Branch = { category: Category; depth: number; path: string; hidden: boolean; first: boolean; last: boolean }

const inOrder = (ctx: Context) => ctx.db.selectFrom('categories').selectAll().orderBy('position').orderBy('name').orderBy('id')

/** Every category in display order, under its full path "Science / Biology". hidden: by itself or by one around it. */
export async function tree(ctx: Context): Promise<Branch[]> {
  const byParent = Map.groupBy(await inOrder(ctx).execute(), (category) => category.parent_id)
  const walk = (parent: number | null, above: Pick<Branch, 'path' | 'hidden' | 'depth'> | null): Branch[] =>
    (byParent.get(parent) ?? []).flatMap((category, place, siblings) => {
      const branch = {
        category,
        depth: above ? above.depth + 1 : 0,
        path: above ? `${above.path} / ${category.name}` : category.name,
        hidden: (above?.hidden ?? false) || !category.visible,
        first: place === 0,
        last: place === siblings.length - 1,
      }
      return [branch, ...walk(category.id, branch)]
    })
  return walk(null, null)
}

/** For a menu of categories. Only people who run the site see the hidden ones. */
export async function options(ctx: Context): Promise<{ value: number; label: string }[]> {
  const all = managesSite(ctx.user)
  return (await tree(ctx)).filter((branch) => all || !branch.hidden).map(({ category, path }) => ({ value: category.id, label: path }))
}

/** A category and everything below it. */
export async function within(ctx: Context, id: number): Promise<number[]> {
  const all = await tree(ctx)
  const from = all.findIndex((branch) => branch.category.id === id)
  if (from < 0) return [id]
  const next = all.findIndex((branch, place) => place > from && branch.depth <= (all[from] as Branch).depth)
  return all.slice(from, next < 0 ? undefined : next).map((branch) => branch.category.id)
}

/**
 * One change of the tree at a time, as in Noodle 1. Locked rows are not enough: two new categories with one ID number
 * would not see each other, and two moves into each other would make a loop.
 */
const lockTree = (ctx: Context) => sql`lock table categories in share row exclusive mode`.execute(ctx.db)

/** Adds a category (null), or changes one. A new or moved one goes to the end. */
export async function save(ctx: Context, category: Category | null, values: CategoryValues): Promise<Category> {
  return inTransaction(ctx, async (ctx) => {
    await lockTree(ctx)
    const rows = await ctx.db.selectFrom('categories').select(['id', 'parent_id', 'position', 'idnumber']).execute()
    const parents = new Map(rows.map((row) => [row.id, row.parent_id]))
    for (let id = values.parent_id; category && id !== null; id = parents.get(id) ?? null) {
      if (id === category.id) fieldErrors({ parent_id: 'A category cannot sit inside itself.' })
    }
    if (values.idnumber !== null && rows.some((row) => row.idnumber === values.idnumber && row.id !== category?.id)) {
      fieldErrors({ idnumber: 'Another category uses this ID number.' })
    }

    const moved = !category || parents.get(category.id) !== values.parent_id
    const position = 1 + Math.max(-1, ...rows.filter((row) => row.parent_id === values.parent_id).map((row) => row.position))
    const row = { ...values, ...(moved && { position }), updated_at: new Date() }
    const saved = await (category
      ? ctx.db.updateTable('categories').set(row).where('id', '=', category.id).returningAll().executeTakeFirstOrThrow()
      : ctx.db.insertInto('categories').values(row).returningAll().executeTakeFirstOrThrow())
    await audit(ctx, category ? 'category.updated' : 'category.created', { subject: ['category', saved.id], data: { name: saved.name } })
    if (moved && category) await updateCourses(ctx, saved.id)
    return saved
  })
}

/** step is -1 (up) or 1 (down). At either end nothing happens. */
export async function move(ctx: Context, category: Category, step: -1 | 1): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    await lockTree(ctx)
    const ids = (await siblings(ctx, category.parent_id)).map((one) => one.id)
    const from = ids.indexOf(category.id)
    const other = ids[from + step]
    if (from >= 0 && other !== undefined) await number(ctx, ids.with(from, other).with(from + step, category.id))
  })
}

/** Orders the categories right inside this one, or the top ones. Those without an ID number go last. */
export async function sort(ctx: Context, parentId: number | null, by: 'name' | 'idnumber', descending: boolean): Promise<void> {
  const compare = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare
  await inTransaction(ctx, async (ctx) => {
    await lockTree(ctx)
    const all = await siblings(ctx, parentId)
    const filled = all.filter((one) => one[by]).sort((one, other) => compare(one[by] as string, other[by] as string) * (descending ? -1 : 1))
    await number(
      ctx,
      [...filled, ...all.filter((one) => !one[by])].map((one) => one.id),
    )
  })
}

/**
 * Hides or shows a category. What sits inside a hidden one is hidden with it but keeps its own setting, so a
 * subcategory that was hidden on purpose stays hidden when the one around it is shown.
 */
export async function setVisible(ctx: Context, category: Category, visible: boolean): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    await lockTree(ctx)
    if (visible && category.parent_id !== null && (await isHidden(ctx, category.parent_id))) {
      fieldErrors({ category: `Show the category around ${category.name} first.` })
    }
    await ctx.db.updateTable('categories').set({ visible, updated_at: new Date() }).where('id', '=', category.id).execute()
    await updateCourses(ctx, category.id)
    await audit(ctx, visible ? 'category.shown' : 'category.hidden', { subject: ['category', category.id], data: { name: category.name } })
  })
}

/** Whatever is inside moves to `into` first. Without it the category has to be empty; deleted courses count too. */
export async function remove(ctx: Context, category: Category, into: Category | null = null): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    await lockTree(ctx)
    const courses = await ctx.db.selectFrom('courses').select('id').where('category_id', '=', category.id).orderBy('id').execute()
    const children = await siblings(ctx, category.id)
    if (!into && courses.length + children.length > 0) {
      fieldErrors({ category: `${category.name} still holds courses or other categories. Move them first. Deleted courses count too.` })
    }
    if (into && (await within(ctx, category.id)).includes(into.id)) fieldErrors({ category: 'Choose a category outside the one you delete.' })
    if (into) {
      for (const { id } of courses) await changeCourse(ctx, id, { category_id: into.id })
      for (const { name, idnumber, description, ...child } of children) {
        await save(ctx, { name, idnumber, description, ...child }, { parent_id: into.id, name, idnumber, description })
      }
    }
    await ctx.db.deleteFrom('categories').where('id', '=', category.id).execute()
    await audit(ctx, 'category.deleted', { subject: ['category', category.id], data: { name: category.name, moved_to: into?.name ?? null } })
  })
}

/** Whether this category, or one around it, is hidden. */
export const isHidden = async (ctx: Context, id: number): Promise<boolean> => (await tree(ctx)).find((branch) => branch.category.id === id)?.hidden ?? false

/** After a category was hidden, shown or moved: its courses turn into drafts, or the ones that were published come back. */
async function updateCourses(ctx: Context, categoryId: number): Promise<void> {
  const courses = await ctx.db
    .selectFrom('courses')
    .select(['id', 'category_id'])
    .where('category_id', 'in', await within(ctx, categoryId))
    .where('deleted_at', 'is', null)
    .where((e) => e.or([e('is_published', '=', true), e('hidden_by_category', '=', true)]))
    .orderBy('id')
    .execute()
  for (const { id } of courses) await changeCourse(ctx, id, {})
}

const siblings = (ctx: Context, parentId: number | null) =>
  inOrder(ctx)
    .where('parent_id', parentId === null ? 'is' : '=', parentId)
    .execute()

async function number(ctx: Context, ids: number[]): Promise<void> {
  for (const [position, id] of ids.entries()) await ctx.db.updateTable('categories').set({ position }).where('id', '=', id).execute()
}
