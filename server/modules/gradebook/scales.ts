import { type SqlBool, sql } from 'kysely'
import type { z } from 'zod'
import { isUsed, type LettersForm, type lettersForm, type outcomeForm, type scaleForm, wordsIn } from '../../../shared/gradebook.ts'
import { activityTypeOf } from '../../core/activities.ts'
import { audit } from '../../core/audit.ts'
import * as availability from '../../core/availability.ts'
import { inTransaction, type PersonContext } from '../../core/context.ts'
import { conflict, fieldErrors, found, refuse } from '../../core/errors.ts'
import * as gradebook from '../../core/gradebook.ts'
import { oneOf } from '../../core/standing.ts'
import { allow, gradeItem, isAdmin, isYes, course as rights } from '../../rights/index.ts'
import { findCourse, managedCourse } from './course.ts'

/** Scales, letters and learning outcomes. The first two belong to a course, or to the site: then the course id is null. */

async function demand(ctx: PersonContext, courseId: number | null): Promise<void> {
  if (courseId !== null) await managedCourse(ctx, courseId)
  else if (!isAdmin(ctx.user)) refuse()
}

/* Letters */

export async function letters(ctx: PersonContext, courseId: number | null): Promise<LettersForm> {
  await demand(ctx, courseId)
  const own = courseId === null ? null : await ctx.db.selectFrom('grade_letters').select('id').where('course_id', '=', courseId).executeTakeFirst()
  return { own: courseId === null || own !== undefined, rows: (await gradebook.letters(ctx, courseId)).map((row) => ({ letter: row.letter, lower: row.lower_percent })) }
}

export async function saveLetters(ctx: PersonContext, courseId: number | null, { own, rows }: z.infer<typeof lettersForm>): Promise<void> {
  await demand(ctx, courseId)
  if (courseId === null && !own) fieldErrors({ rows: 'The site needs letters of its own.' })
  const used = own ? rows.filter(isUsed) : []
  await inTransaction(ctx, async (ctx) => {
    // Two people at once would leave the letters of both.
    await sql`lock table grade_letters in share row exclusive mode`.execute(ctx.db)
    await ctx.db.deleteFrom('grade_letters').where(sql<SqlBool>`course_id is not distinct from ${courseId}`).execute()
    const now = new Date()
    if (used.length > 0) {
      await ctx.db
        .insertInto('grade_letters')
        .values(used.map(({ letter, lower }) => ({ course_id: courseId, letter, lower_percent: lower as number, created_at: now, updated_at: now })))
        .execute()
    }
    await audit(ctx, 'letters.changed', {
      courseId,
      subject: courseId === null ? null : ['course', courseId],
      data: { letters: Object.fromEntries(used.map(({ letter, lower }) => [letter, lower])) },
    })
  })
}

/* Scales */

export async function scales(ctx: PersonContext, courseId: number | null) {
  await demand(ctx, courseId)
  const all = await gradebook.scalesFor(ctx, courseId)
  const view = ({ id, name, words, description }: gradebook.Scale) => ({ id, name, words: words as string[], description })
  return {
    own: all.filter((scale) => scale.course_id === courseId).map(view),
    /** Those of the site, which a course can use and not change. */
    shared: courseId === null ? [] : all.filter((scale) => scale.course_id === null).map(view),
  }
}

/** The scale, locked. One of another course, or of the site while a course is open, is not there. */
const ownScale = async (ctx: PersonContext, courseId: number | null, id: number): Promise<gradebook.Scale> =>
  found(
    await ctx.db
      .selectFrom('scales')
      .selectAll()
      .where('id', '=', id)
      .where(sql<SqlBool>`course_id is not distinct from ${courseId}`)
      .where('deleted_at', 'is', null)
      .forUpdate()
      .executeTakeFirst(),
  )

/** Also by an item that was taken out, because that one can come back with its grades. */
async function isInUse(ctx: PersonContext, id: number): Promise<boolean> {
  const { rows } = await sql<{ used: boolean }>`select exists (select from grade_items where scale_id = ${id})
    or exists (select from outcomes where scale_id = ${id} and deleted_at is null) as used`.execute(ctx.db)
  return rows[0]?.used === true
}

export async function saveScale(ctx: PersonContext, courseId: number | null, scaleId: number | null, form: z.infer<typeof scaleForm>): Promise<void> {
  await demand(ctx, courseId)
  const words = wordsIn(form.words)
  await inTransaction(ctx, async (ctx) => {
    const scale = scaleId === null ? null : await ownScale(ctx, courseId, scaleId)
    // A grade is a place in the list, so changing how many there are would change every grade.
    if (scale && words.length !== (scale.words as string[]).length && (await isInUse(ctx, scale.id))) {
      fieldErrors({ words: 'This scale is in use. You can rename its words, but not add or remove any.' })
    }
    const now = new Date()
    const values = { name: form.name, words: JSON.stringify(words), description: form.description || null, updated_at: now }
    const { id } = scale
      ? await ctx.db.updateTable('scales').set(values).where('id', '=', scale.id).returning('id').executeTakeFirstOrThrow()
      : await ctx.db
          .insertInto('scales')
          .values({ ...values, course_id: courseId, created_at: now })
          .returning('id')
          .executeTakeFirstOrThrow()
    await audit(ctx, 'scale.saved', { courseId, subject: ['scale', id], data: { name: form.name, words } })
  })
}

export async function deleteScale(ctx: PersonContext, courseId: number | null, scaleId: number): Promise<void> {
  await demand(ctx, courseId)
  await inTransaction(ctx, async (ctx) => {
    const scale = await ownScale(ctx, courseId, scaleId)
    if (await isInUse(ctx, scale.id)) conflict('This scale is in use, so it cannot be deleted.')
    await ctx.db.updateTable('scales').set({ deleted_at: new Date() }).where('id', '=', scale.id).execute()
    await audit(ctx, 'scale.deleted', { courseId, subject: ['scale', scale.id], data: { name: scale.name } })
  })
}

/* Learning outcomes: written by teachers, read by everyone in the course */

export async function outcomes(ctx: PersonContext, courseId: number) {
  const course = await findCourse(ctx, courseId)
  allow(await rights.view(ctx, course))
  const canManage = isYes(await gradeItem.create(ctx, course))
  const list = await ctx.db
    .selectFrom('outcomes')
    .leftJoin('scales', 'scales.id', 'outcomes.scale_id')
    .select(['outcomes.id', 'outcomes.name', 'outcomes.short_name', 'outcomes.description', 'outcomes.scale_id', 'scales.name as scale'])
    .where('outcomes.course_id', '=', course.id)
    .where('outcomes.deleted_at', 'is', null)
    .orderBy('outcomes.short_name')
    .orderBy('outcomes.id')
    .execute()
  const practised = await ctx.db
    .selectFrom('activity_outcome')
    .innerJoin('activities', 'activities.id', 'activity_outcome.activity_id')
    .select(['activity_outcome.outcome_id', 'activities.id', 'activities.title', 'activities.type'])
    .where('activity_outcome.outcome_id', '=', oneOf(list.map((outcome) => outcome.id)))
    .where('activities.deleted_at', 'is', null)
    // A hidden activity gives nothing away, not even its name.
    .where(await availability.visibleTo(ctx, ctx.user))
    .orderBy('activities.title')
    .orderBy('activities.id')
    .execute()

  return {
    isStaff: isYes(await rights.viewGradebook(ctx, course)),
    outcomes: list.map((outcome) => ({
      ...outcome,
      activities: practised
        .filter((one) => one.outcome_id === outcome.id)
        .map((activity) => ({ id: activity.id, title: activity.title, icon: activityTypeOf(activity).icon, category: activityTypeOf(activity).category })),
    })),
    /** What the dialog offers. Only for those who may change them. */
    choices: canManage
      ? {
          scales: (await gradebook.scalesFor(ctx, course.id)).map(({ id, name }) => ({ id, name })),
          activities: await ctx.db
            .selectFrom('activities')
            .select(['id', 'title'])
            .where('course_id', '=', course.id)
            .where('deleted_at', 'is', null)
            .orderBy('title')
            .orderBy('id')
            .execute(),
        }
      : null,
  }
}

const ownOutcome = async (ctx: PersonContext, courseId: number, id: number) =>
  found(
    await ctx.db
      .selectFrom('outcomes')
      .select(['id', 'name', 'scale_id'])
      .where('id', '=', id)
      .where('course_id', '=', courseId)
      .where('deleted_at', 'is', null)
      .forUpdate()
      .executeTakeFirst(),
  )

export async function saveOutcome(ctx: PersonContext, courseId: number, outcomeId: number | null, { linked, ...form }: z.infer<typeof outcomeForm>): Promise<void> {
  const course = await managedCourse(ctx, courseId)
  await inTransaction(ctx, async (ctx) => {
    const old = outcomeId === null ? null : await ownOutcome(ctx, course.id, outcomeId)
    // One that was deleted since stays with the outcome that has it.
    if (form.scale_id !== null && form.scale_id !== old?.scale_id && !(await gradebook.scalesFor(ctx, course.id)).some((scale) => scale.id === form.scale_id)) {
      fieldErrors({ scale_id: 'Choose a scale from the list.' })
    }
    const activities = await ctx.db
      .selectFrom('activities')
      .select('id')
      .where('course_id', '=', course.id)
      .where('deleted_at', 'is', null)
      .where('id', '=', oneOf(linked))
      .execute()
    if (activities.length !== new Set(linked).size) fieldErrors({ linked: 'Choose activities of this course.' })

    const now = new Date()
    const values = { ...form, description: form.description || null, updated_at: now }
    const { id } = old
      ? await ctx.db.updateTable('outcomes').set(values).where('id', '=', old.id).returning('id').executeTakeFirstOrThrow()
      : await ctx.db
          .insertInto('outcomes')
          .values({ ...values, course_id: course.id, created_at: now })
          .returning('id')
          .executeTakeFirstOrThrow()
    await ctx.db.deleteFrom('activity_outcome').where('outcome_id', '=', id).execute()
    if (activities.length > 0) {
      await ctx.db
        .insertInto('activity_outcome')
        .values(activities.map((activity) => ({ activity_id: activity.id, outcome_id: id })))
        .execute()
    }
    await audit(ctx, 'outcome.saved', { courseId: course.id, subject: ['outcome', id], data: { name: form.name } })
  })
}

export async function deleteOutcome(ctx: PersonContext, courseId: number, outcomeId: number): Promise<void> {
  const course = await managedCourse(ctx, courseId)
  await inTransaction(ctx, async (ctx) => {
    const { id, name } = await ownOutcome(ctx, course.id, outcomeId)
    await ctx.db.deleteFrom('activity_outcome').where('outcome_id', '=', id).execute()
    await ctx.db.updateTable('outcomes').set({ deleted_at: new Date() }).where('id', '=', id).execute()
    await audit(ctx, 'outcome.deleted', { courseId: course.id, subject: ['outcome', id], data: { name } })
  })
}
