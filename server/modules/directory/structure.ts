import { z } from 'zod'
import { categoryForm, courseList, moveCoursesForm } from '../../../shared/directory.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, found } from '../../core/errors.ts'
import { oneOf } from '../../core/standing.ts'
import { contains } from '../../core/text.ts'
import { person, router } from '../../core/trpc.ts'
import { type Answer, allow, type CourseRow, category as categoryRights, course as courseRights } from '../../rights/index.ts'
import * as categories from '../courses/categories.ts'
import { changeCourse, removeCourse, restoreCourse } from '../courses/courses.ts'

/** The page where site staff order categories and courses. Every change is in the module courses. */

const id = z.number().int().min(1)
const onlyCategory = z.object({ categoryId: id })
const onlyCourse = z.object({ courseId: id })

const categoryOf = async (ctx: Context, id: number): Promise<categories.Category> =>
  found(await ctx.db.selectFrom('categories').selectAll().where('id', '=', id).executeTakeFirst())

/** A course this person may change in this way. deleted: only those that were deleted. */
async function courseOf(ctx: PersonContext, id: number, may: (ctx: Context, course: CourseRow) => Promise<Answer>, { deleted = false } = {}) {
  allow(await categoryRights.create(ctx))
  const course = found(
    await ctx.db
      .selectFrom('courses')
      .selectAll()
      .where('id', '=', id)
      .where('deleted_at', deleted ? 'is not' : 'is', null)
      .executeTakeFirst(),
  )
  allow(await may(ctx, course))
  return course
}

/** Its choice of a category under the field that the form has for it. */
const into = async (ctx: Context, field: string, id: number | null): Promise<categories.Category | null> => {
  if (id === null) return null
  const category = await ctx.db.selectFrom('categories').selectAll().where('id', '=', id).executeTakeFirst()
  return category ?? fieldErrors({ [field]: 'Choose a category from the list.' })
}

export const categoriesRouter = router({
  tree: person.query(async ({ ctx }) => {
    allow(await categoryRights.create(ctx))
    const counts = await ctx.db
      .selectFrom('courses')
      .select((e) => ['category_id as id', e.fn.countAll<number>().as('courses')])
      .where('deleted_at', 'is', null)
      .groupBy('category_id')
      .execute()
    const courses = new Map(counts.map((one) => [one.id, one.courses]))
    return (await categories.tree(ctx)).map(({ category, ...branch }) => ({
      ...branch,
      id: category.id,
      name: category.name,
      visible: category.visible,
      courses: courses.get(category.id) ?? 0,
    }))
  }),

  /** The form of a category, or of a new one. `parents`: where it can sit, so not inside itself. */
  form: person.input(z.object({ categoryId: id.nullable() })).query(async ({ ctx, input }) => {
    allow(await categoryRights.create(ctx))
    const category = input.categoryId === null ? null : await categoryOf(ctx, input.categoryId)
    const inside = category ? await categories.within(ctx, category.id) : []
    return {
      parents: (await categories.options(ctx)).filter((one) => !inside.includes(one.value)),
      values: category && { parent_id: category.parent_id, name: category.name, idnumber: category.idnumber ?? '', description: category.description ?? '' },
    }
  }),

  save: person.input(z.object({ categoryId: id.nullable(), form: categoryForm })).mutation(async ({ ctx, input }) => {
    allow(await (input.categoryId === null ? categoryRights.create(ctx) : categoryRights.update(ctx)))
    const category = input.categoryId === null ? null : await categoryOf(ctx, input.categoryId)
    await into(ctx, 'parent_id', input.form.parent_id)
    return { id: (await categories.save(ctx, category, input.form)).id }
  }),

  move: person.input(onlyCategory.extend({ step: z.union([z.literal(-1), z.literal(1)]) })).mutation(async ({ ctx, input }) => {
    allow(await categoryRights.update(ctx))
    await categories.move(ctx, await categoryOf(ctx, input.categoryId), input.step)
  }),

  /** Those right inside this category; null for the top ones. */
  sort: person.input(z.object({ categoryId: id.nullable(), by: z.enum(['name', 'idnumber']), descending: z.boolean() })).mutation(async ({ ctx, input }) => {
    allow(await categoryRights.update(ctx))
    if (input.categoryId !== null) await categoryOf(ctx, input.categoryId)
    await categories.sort(ctx, input.categoryId, input.by, input.descending)
  }),

  show: person.input(onlyCategory.extend({ visible: z.boolean() })).mutation(async ({ ctx, input }) => {
    allow(await categoryRights.update(ctx))
    await categories.setVisible(ctx, await categoryOf(ctx, input.categoryId), input.visible)
  }),

  /** into: where its courses and subcategories go. */
  remove: person.input(onlyCategory.extend({ into: id.nullable() })).mutation(async ({ ctx, input }) => {
    allow(await categoryRights.delete(ctx))
    await categories.remove(ctx, await categoryOf(ctx, input.categoryId), await into(ctx, 'into', input.into))
  }),
})

export const coursesRouter = router({
  list: person.input(courseList).query(async ({ ctx, input: { category, q, status, sort, page } }) => {
    allow(await categoryRights.create(ctx))
    const perPage = 20
    const matching = ctx.db
      .selectFrom('courses')
      .where('courses.deleted_at', status === 'deleted' ? 'is not' : 'is', null)
      .where((e) => e.or([contains<'courses'>('courses.title', q)(e), contains<'courses'>('courses.code', q)(e), ...(q ? [contains<'courses'>('courses.id_number', q)(e)] : [])]))
      .$if(category !== null, (query) => query.where('courses.category_id', '=', category))
      .$if(status === 'shown' || status === 'hidden', (query) => query.where('courses.is_published', '=', status === 'shown'))
    const { total } = await matching.select((e) => e.fn.countAll<number>().as('total')).executeTakeFirstOrThrow()
    const courses = await matching
      .select(['id', 'title', 'code', 'is_published', 'hidden_by_category', 'deleted_at'])
      .orderBy(sort === 'newest' ? 'created_at' : sort, sort === 'newest' ? 'desc' : 'asc')
      .orderBy('id')
      .limit(perPage)
      .offset((page - 1) * perPage)
      .execute()
    return { courses, total, perPage }
  }),

  details: person.input(onlyCourse).query(async ({ ctx, input }) => {
    const { id, title, code, id_number, category_id, is_published } = await courseOf(ctx, input.courseId, courseRights.update)
    const counts = await ctx.db
      .selectNoFrom((e) => [
        e.selectFrom('enrolments').select(e.fn.countAll<number>().as('n')).where('course_id', '=', id).where('ended_at', 'is', null).as('people'),
        e.selectFrom('sections').select(e.fn.countAll<number>().as('n')).where('course_id', '=', id).where('deleted_at', 'is', null).as('sections'),
        e.selectFrom('activities').select(e.fn.countAll<number>().as('n')).where('course_id', '=', id).where('deleted_at', 'is', null).as('activities'),
      ])
      .executeTakeFirstOrThrow()
    const category = (await categories.options(ctx)).find((one) => one.value === category_id)?.label ?? ''
    return { id, title, code, id_number, category, is_published, ...counts }
  }),

  /** Showing a course in a hidden category waits until the category is shown: `waits`. */
  show: person.input(onlyCourse.extend({ visible: z.boolean() })).mutation(async ({ ctx, input }) => {
    const { id } = await courseOf(ctx, input.courseId, courseRights.update)
    // Hiding takes the mark of the category away too, or showing the category would bring the course back against this wish.
    const course = await changeCourse(ctx, id, input.visible ? { is_published: true } : { is_published: false, hidden_by_category: false })
    return { waits: input.visible && !course.is_published }
  }),

  move: person.input(moveCoursesForm).mutation(async ({ ctx, input }) => {
    allow(await categoryRights.create(ctx))
    await into(ctx, 'category_id', input.category_id)
    const courses = await ctx.db.selectFrom('courses').selectAll().where('id', '=', oneOf(input.courses)).where('deleted_at', 'is', null).orderBy('id').execute()
    for (const answer of await Promise.all(courses.map((course) => courseRights.update(ctx, course)))) allow(answer)
    await inTransaction(ctx, async (ctx) => {
      for (const { id } of courses) await changeCourse(ctx, id, { category_id: input.category_id })
    })
  }),

  remove: person.input(onlyCourse).mutation(async ({ ctx, input }) => {
    await removeCourse(ctx, await courseOf(ctx, input.courseId, courseRights.delete))
  }),

  restore: person.input(onlyCourse).mutation(async ({ ctx, input }) => {
    await restoreCourse(ctx, await courseOf(ctx, input.courseId, courseRights.restore, { deleted: true }))
  }),
})
