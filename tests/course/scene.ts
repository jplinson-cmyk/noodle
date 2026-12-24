import type { KyselyPlugin } from 'kysely'
import { z } from 'zod'
import { type Activity, defineActivityType, type Section } from '../../server/core/activities.ts'
import * as availability from '../../server/core/availability.ts'
import { type Context, systemContext } from '../../server/core/context.ts'
import { courseRules } from '../../server/core/course-rules.ts'
import { gradeReleased } from '../../server/core/gradebook.ts'
import { defineModule, install, type Module } from '../../server/core/module.ts'
import { noticeJobs } from '../../server/core/notify.ts'
import type { Db } from '../../server/db/client.ts'
import type { Restriction, RestrictionSet } from '../../shared/course.ts'
import { type Given, makeKit, type Row } from '../kit/index.ts'

/** A page with a body, for creating, changing and copying. */
export const pageType = defineActivityType<{ body: string }>({
  key: 'page',
  label: 'Page',
  description: 'A text.',
  icon: 'document-text',
  category: 'resource',
  defaults: { body: '' },
  settings: z.object({ body: z.string().min(1, 'Write some content.') }),
  async load(ctx, { id }) {
    const page = await ctx.db.selectFrom('pages').select('body').where('activity_id', '=', id).executeTakeFirst()
    return { body: page?.body ?? '' }
  },
  async save(ctx, { id }, { body }) {
    await ctx.db
      .insertInto('pages')
      .values({ activity_id: id, body })
      .onConflict((conflict) => conflict.column('activity_id').doUpdateSet({ body }))
      .execute()
  },
})

const plain = { description: '', icon: 'star', defaults: {}, settings: z.object({}), load: async () => ({}), save: async () => {} }
/** What the rules of a course need to know about the other types. */
const types = defineModule({
  name: 'test-types',
  activityTypes: [
    pageType,
    defineActivityType({ ...plain, key: 'link', label: 'URL', category: 'resource' }),
    defineActivityType({ ...plain, key: 'label', label: 'Text on the course page', category: 'resource', showsInline: true, completionRules: ['none', 'manual'] }),
    defineActivityType({
      ...plain,
      key: 'assignment',
      label: 'Assignment',
      category: 'assessment',
      graded: true,
      completionRules: ['none', 'manual', 'viewed', 'submitted', 'passed'],
    }),
    defineActivityType({
      ...plain,
      key: 'quiz',
      label: 'Quiz',
      category: 'assessment',
      graded: true,
      readsEarly: true,
      completionRules: ['none', 'manual', 'viewed', 'submitted', 'passed'],
    }),
    defineActivityType({ ...plain, key: 'forum', label: 'Forum', category: 'communication', completionRules: ['none', 'manual', 'viewed', 'submitted'] }),
  ],
  notices: [gradeReleased],
  jobs: noticeJobs,
})

export const setModules = (...more: Module[]): void => install([courseRules, types, ...more])
setModules()

const isJson = (value: unknown) => typeof value === 'object' && value !== null && !(value instanceof Date)

/** A published course with one section, a teacher and a student. */
export async function makeScene(given: Given<'courses'> = {}) {
  const t = await makeKit()
  const course = await t.make.course({ is_published: true, completion_enabled: true, starts_at: null, ends_at: null, ...given })
  const section = await t.make.section({ course_id: course.id, title: 'Week one' })
  const teacher = await t.make.teacher(course)
  const student = await t.make.student(course)
  /** A new request of this person: nothing is remembered of the last one. */
  const as = (user: Row<'users'> | null): Context => ({ ...systemContext(t.db), user: user as Context['user'] })

  async function change(table: 'activities', id: number, values: Record<string, unknown>): Promise<Activity>
  async function change(table: 'sections', id: number, values: Record<string, unknown>): Promise<Section>
  async function change(table: 'courses', id: number, values: Record<string, unknown>): Promise<Row<'courses'>>
  async function change(table: 'activities' | 'sections' | 'courses', id: number, values: Record<string, unknown>): Promise<unknown> {
    const set = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, isJson(value) ? JSON.stringify(value) : value]))
    return t.db
      .updateTable(table)
      .set({ ...set, updated_at: new Date() })
      .where('id', '=', id)
      .returningAll()
      .executeTakeFirstOrThrow()
  }

  return {
    ...{ t, course, section, teacher, student, as, change },
    db: t.db,
    make: t.make,
    activity: (values: Given<'activities'> = {}) => t.make.activity({ type: 'link', course_id: course.id, section_id: section.id, ...values }),
    check: (item: Activity | Section, user = student) => availability.check(as(user), item, user.id),
    insideOf: (subsection: Activity) => t.db.selectFrom('sections').selectAll().where('parent_activity_id', '=', subsection.id).executeTakeFirstOrThrow(),
    async ids(sectionId: number) {
      const rows = await t.db.selectFrom('activities').select('id').where('section_id', '=', sectionId).where('deleted_at', 'is', null).orderBy('position').execute()
      return rows.map((row) => row.id)
    },
    async finished(user = student) {
      const row = await t.db.selectFrom('enrolments').select('completed_at').where('course_id', '=', course.id).where('user_id', '=', user.id).executeTakeFirstOrThrow()
      return row.completed_at !== null
    },
    async done(activityId: number) {
      const rows = await t.db.selectFrom('activity_completions').select('user_id').where('activity_id', '=', activityId).orderBy('user_id').execute()
      return rows.map((row) => row.user_id)
    },
    async audited(name: string) {
      const rows = await t.db.selectFrom('audit_events').select('data').where('name', '=', name).orderBy('id').execute()
      return rows.map((row) => row.data)
    },
  }
}
export type Scene = Awaited<ReturnType<typeof makeScene>>

type Loose<One> = One extends unknown ? Omit<One, 'show'> & { show?: boolean } : never
/** "Restrict access" in the stored form. */
export const rules = (conditions: Loose<Restriction>[], set: Partial<RestrictionSet> = {}): RestrictionSet => ({
  must: true,
  match: 'all',
  show: true,
  ...set,
  conditions: conditions.map((one) => ({ show: true, ...one }) as Restriction),
})
export const inSeconds = (seconds: number): Date => new Date(Math.floor(Date.now() / 1000 + seconds) * 1000)
export const date = (direction: 'from' | 'until', seconds: number) => ({ type: 'date', direction, at: inSeconds(seconds).toISOString() }) as const
export const waitsFor = (activity_id: number, state: 'complete' | 'incomplete' | 'passed' | 'failed' = 'complete') => ({ type: 'completion', activity_id, state }) as const

/** How many times the work asks the database. */
export async function queries(db: Db, work: (db: Db) => Promise<unknown>): Promise<number> {
  let count = 0
  const counter: KyselyPlugin = {
    transformQuery({ node }) {
      count++
      return node
    },
    transformResult: async ({ result }) => result,
  }
  await work(db.withPlugin(counter))
  return count
}
