import { type KyselyPlugin, sql } from 'kysely'
import { type Activity, activityForm, changeActivity, createActivity } from '../../server/core/activities.ts'
import type { PersonContext } from '../../server/core/context.ts'
import { activityInput } from '../../shared/course.ts'
import type { GlossarySettings, WikiSettings } from '../../shared/knowledge.ts'
import { type Api, type Given, makeKit, type Row } from '../kit/index.ts'

type User = Row<'users'>
type EntryInput = Parameters<Api['knowledge']['glossary']['save']>[0]

/** A course with a teacher and two students, and short ways to make a glossary or a wiki and to write in it. */
export async function makeScene(values: Given<'courses'> = {}) {
  const t = await makeKit()
  const course = await t.make.course({ completion_enabled: true, starts_at: null, ends_at: null, ...values })
  const section = await t.make.section({ course_id: course.id, title: 'Week one' })
  const teacher = await t.make.teacher(course, { name: 'Tara Teacher' })
  const student = await t.make.student(course, { name: 'Ada First' })
  const classmate = await t.make.student(course, { name: 'Ben Second' })

  const glossaryOf = (user: User) => t.as(user).knowledge.glossary
  const wikiOf = (user: User) => t.as(user).knowledge.wiki
  const fresh = (activity: { id: number }) => t.db.selectFrom('activities').selectAll().where('id', '=', activity.id).executeTakeFirstOrThrow()

  /** Made with the form of the teacher, as the page does it. */
  const activity = async (type: 'glossary' | 'wiki', settings: object, values: object = {}): Promise<Activity> =>
    createActivity(await t.ctxOf(teacher), course.id, type, activityInput.parse({ title: 'Words', section_id: section.id, ...values, settings }))
  const change = async (activity: Activity, settings: object, values: object = {}): Promise<Activity> => {
    const now = await fresh(activity)
    const old = await activityForm(await t.ctxOf(teacher), now)
    return changeActivity(await t.ctxOf(teacher), now, activityInput.parse({ ...old, ...values, settings: { ...(old.settings as object), ...settings } }))
  }

  const entryInput = (activityId: number, concept: string, more: Partial<EntryInput> = {}): EntryInput => ({
    ...{ activityId, id: null, concept, definition: `Meaning of ${concept}`, keywords: '', categories: [], uploads: [] },
    ...{ is_linked: false, is_case_sensitive: false, is_whole_word: true },
    ...more,
  })

  return {
    ...{ t, db: t.db, make: t.make, course, section, teacher, student, classmate, glossaryOf, wikiOf, change, fresh, entryInput },
    glossary: (settings: Partial<GlossarySettings> = {}, values: object = {}) => activity('glossary', settings, values),
    wiki: (settings: Partial<WikiSettings> = {}, values: object = {}) => activity('wiki', { first_page: 'Home', ...settings }, values),
    /** Adds an entry and gives its id. */
    entry: async (activity: { id: number }, concept: string, by: User = teacher, more: Partial<EntryInput> = {}): Promise<number> =>
      (await glossaryOf(by).save(entryInput(activity.id, concept, more))).id,
    list: (user: User, activity: { id: number }, input: Partial<Parameters<Api['knowledge']['glossary']['list']>[0]> = {}) =>
      glossaryOf(user).list({ activityId: activity.id, ...input }),
    /** Writes the next version of a page, whatever stands there. */
    async page(activity: { id: number }, title: string, body: string, by: User = teacher, space = 'all') {
      const newest = await t.db
        .selectFrom('wiki_versions')
        .innerJoin('wiki_pages', 'wiki_pages.id', 'wiki_page_id')
        .select((eb) => eb.fn.max('number').as('number'))
        .where('activity_id', '=', activity.id)
        .where('space', '=', space)
        .where('title', '=', title)
        .where('deleted_at', 'is', null)
        .executeTakeFirst()
      await wikiOf(by).save({ activityId: activity.id, space, title, body, base: newest?.number ?? 0 })
      return t.db
        .selectFrom('wiki_pages')
        .selectAll()
        .where('activity_id', '=', activity.id)
        .where('space', '=', space)
        .where('title', '=', title)
        .where('deleted_at', 'is', null)
        .executeTakeFirstOrThrow()
    },
    /** The texts of a page, the oldest first. */
    texts: async (page: { id: number }) =>
      (await t.db.selectFrom('wiki_versions').select('body').where('wiki_page_id', '=', page.id).orderBy('number').execute()).map((version) => version.body),
    rows: async (table: 'glossary_entries' | 'glossary_comments' | 'wiki_pages' | 'wiki_versions' | 'wiki_comments' | 'files' | 'activity_completions') =>
      Number((await sql<{ n: string }>`select count(*) as n from ${sql.table(table)}`.execute(t.db)).rows[0]?.n),
    events: async (name: string) => (await t.db.selectFrom('audit_events').selectAll().where('name', '=', name).orderBy('id').execute()).map((event) => event.data),
  }
}
export type Scene = Awaited<ReturnType<typeof makeScene>>

/** Counts the queries of what is done with this context. */
export async function queriesOf(ctx: PersonContext, work: (ctx: PersonContext) => Promise<unknown>): Promise<number> {
  let count = 0
  const counter: KyselyPlugin = {
    transformQuery: ({ node }) => {
      count++
      return node
    },
    transformResult: async ({ result }) => result,
  }
  await work({ ...ctx, memo: new Map(), db: ctx.db.withPlugin(counter) })
  return count
}

/** For toMatchObject on a failed call: the message at each field. */
export const wrong = (fields: Record<string, unknown>) => ({ cause: { fields } })
export const refused = { code: 'FORBIDDEN' }
export const gone = { code: 'NOT_FOUND' }
export const clash = (message: unknown) => ({ code: 'CONFLICT', message })
