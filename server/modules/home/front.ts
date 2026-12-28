import { type SqlBool, sql } from 'kysely'
import type { Context } from '../../core/context.ts'
import { settings } from '../../core/settings.ts'
import { words } from './common.ts'

/** The first page of the site. An administrator chooses its parts under Site administration, Front page. */

/** The courses a stranger sees in the catalogue: published, and open to join. */
const isOpen = sql<SqlBool>`(courses.deleted_at is null and courses.is_published and courses.self_enrolment)`

/** Null for a visitor when everyone has to log in: they go straight to that page. */
export async function readFront(ctx: Context, page: number) {
  const [forGuests, forPeople, force] = await Promise.all([settings.get(ctx, 'front_items_guest'), settings.get(ctx, 'front_items_user'), settings.get(ctx, 'force_login')])
  if (!ctx.user && force) return null

  const parts = ctx.user && forPeople.length > 0 ? forPeople : forGuests
  return {
    parts,
    summary: parts.includes('summary') ? await settings.get(ctx, 'front_summary') : null,
    categories: parts.includes('categories') ? await categories(ctx) : [],
    courses: parts.includes('courses') ? await courses(ctx, page) : null,
  }
}

async function categories(ctx: Context) {
  const depth = await settings.get(ctx, 'front_category_depth')
  const rows = await ctx.db
    .selectFrom('categories')
    .select([
      'id',
      'parent_id',
      'name',
      (eb) => eb.selectFrom('courses').whereRef('courses.category_id', '=', 'categories.id').where(isOpen).select(eb.fn.countAll<number>().as('n')).as('courses'),
    ])
    // What stands inside a hidden one is not reached below.
    .where('visible', '=', true)
    .orderBy('position')
    .orderBy('name')
    .orderBy('id')
    .execute()
  const inside = Map.groupBy(rows, (row) => row.parent_id)
  const walk = (parent: number | null, level: number): { id: number; name: string; depth: number; courses: number }[] =>
    level >= depth ? [] : (inside.get(parent) ?? []).flatMap(({ id, name, courses }) => [{ id, name, depth: level, courses: Number(courses) }, ...walk(id, level + 1)])
  return walk(null, 0)
}

async function courses(ctx: Context, page: number) {
  const perPage = await settings.get(ctx, 'front_courses_per_page')
  const [rows, count] = await Promise.all([
    ctx.db
      .selectFrom('courses')
      .leftJoin('categories', 'categories.id', 'courses.category_id')
      .select(['courses.id', 'courses.title', 'courses.summary', 'categories.name as category'])
      .where(isOpen)
      .orderBy('courses.title')
      .orderBy('courses.id')
      .limit(perPage)
      .offset((page - 1) * perPage)
      .execute(),
    ctx.db
      .selectFrom('courses')
      .select((eb) => eb.fn.countAll<number>().as('n'))
      .where(isOpen)
      .executeTakeFirstOrThrow(),
  ])
  return { rows: rows.map((row) => ({ ...row, summary: words(row.summary, 200) })), total: Number(count.n), page, perPage }
}
