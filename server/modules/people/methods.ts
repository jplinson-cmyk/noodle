import { type Selectable, sql } from 'kysely'
import type { z } from 'zod'
import { type CourseRoleName, type cohortForm, courseRoles, enrolmentMethods, type guestForm, type MethodKey, type MethodType, type selfForm } from '../../../shared/people.ts'
import type { Course } from '../../core/activities.ts'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { conflict, fieldErrors, found } from '../../core/errors.ts'
import { addMembers, inOrder } from '../../core/groups.ts'
import { decrypt, encrypt } from '../../core/secret.ts'
import { settings } from '../../core/settings.ts'
import { oneOf } from '../../core/standing.ts'
import { time } from '../../core/time.ts'
import type { DB } from '../../db/types.ts'
import { allow, enrolment as enrolmentRights, guests, isYes, joining, managesSite } from '../../rights/index.ts'
import { changeCourse, newKey } from '../courses/courses.ts'
import { changeEnrolment, endEnrolments, enrol } from './enrolments.ts'

/**
 * The ways into a course, and the only writer of enrolment_methods. Every course has one manual, one guest and one self
 * enrolment row. Whether self enrolment takes new people, and its key, stay on the course; the rest is in the row.
 */

type Row = Selectable<DB['enrolment_methods']>
/** Without an id: a row that every course has, but that nobody has changed yet. */
type Method = Pick<Row, 'course_id' | 'type' | 'name' | 'enabled' | 'position' | 'settings'> & { id: number | null }
type CohortSettings = { cohort_id: number; role: CourseRoleName; group_id: number | null }

const fixed = ['manual', 'guest', 'self'] as const

const absent = (course: Pick<Course, 'id' | 'self_enrolment'>, rows: Row[]): Method[] =>
  fixed.flatMap((type, position) =>
    rows.some((row) => row.type === type)
      ? []
      : [{ id: null, course_id: course.id, type, name: null, enabled: type === 'manual' || (type === 'self' && course.self_enrolment), position, settings: null }],
  )

const stored = (ctx: Context, courseId: number): Promise<Row[]> =>
  ctx.db.selectFrom('enrolment_methods').selectAll().where('course_id', '=', courseId).orderBy('position').orderBy('id').execute()

const keyOf = (method: Method): MethodKey => (method.type === 'cohort' ? (method.id ?? 0) : (method.type as (typeof fixed)[number]))
const nameOf = (method: Method): string => method.name || enrolmentMethods[method.type as MethodType] + (method.type === 'self' ? ` (${courseRoles.student})` : '')
/** Switching or changing it does the same to everyone in it. */
const mayChange = (ctx: Context, method: Method) => enrolmentRights.changeMethod(ctx, { ...method, id: method.id ?? 0 })

const readCourse = async (ctx: Context, id: number): Promise<Course> => found(await ctx.db.selectFrom('courses').selectAll().where('id', '=', id).executeTakeFirst())

/** Teachers only learn about cohorts that are visible to them. */
const cohortsFor = (ctx: Context) =>
  ctx.db
    .selectFrom('cohorts')
    .select(['id', 'name'])
    .$if(!managesSite(ctx.user), (query) => query.where('visible', '=', true))
    .orderBy('name')
    .execute()

export async function rolesToGive(ctx: Context, course: Course): Promise<CourseRoleName[]> {
  const all = Object.keys(courseRoles) as CourseRoleName[]
  const answers = await Promise.all(all.map((role) => enrolmentRights.create(ctx, course, role)))
  return all.filter((_, i) => isYes(answers[i] ?? 'no'))
}

export async function listMethods(ctx: Context, courseId: number) {
  const course = await readCourse(ctx, courseId)
  const rows = await stored(ctx, courseId)
  const methods = [...rows, ...absent(course, rows)].sort((a, b) => a.position - b.position)
  const [changeable, counts, cohorts, groups, roles, guestsAllowed] = await Promise.all([
    Promise.all(methods.map(async (method) => isYes(await mayChange(ctx, method)))),
    ctx.db
      .selectFrom('enrolments')
      .select(['method', 'method_id', sql<number>`count(*)`.as('people')])
      .where('course_id', '=', courseId)
      .where('ended_at', 'is', null)
      .groupBy(['method', 'method_id'])
      .execute(),
    cohortsFor(ctx),
    ctx.db.selectFrom('groups').select(['id', 'name']).where('course_id', '=', courseId).execute(),
    rolesToGive(ctx, course),
    settings.get(ctx, 'allow_guest_access'),
  ])
  const people = (method: Method) =>
    counts.filter((row) => row.method === method.type && (method.type !== 'cohort' || row.method_id === method.id)).reduce((sum, row) => sum + Number(row.people), 0)
  return {
    course: { id: course.id, title: course.title, code: course.code },
    guestsAllowed,
    cohorts,
    groups: inOrder(groups),
    roles,
    methods: methods.map((method, i) => ({
      key: keyOf(method),
      type: method.type as MethodType,
      name: nameOf(method),
      enabled: method.enabled,
      /** Guests are in no list. */
      people: method.type === 'guest' ? null : people(method),
      mayChange: changeable[i] ?? false,
    })),
  }
}

/** For the form. Keys and passwords are in it: a teacher tells them to the class. */
export async function readMethod(ctx: Context, courseId: number, key: MethodKey) {
  const course = await readCourse(ctx, courseId)
  const rows = await stored(ctx, courseId)
  const method = found([...rows, ...absent(course, rows)].find((one) => keyOf(one) === key))
  const common = { name: method.name ?? '', enabled: method.enabled, mayChange: isYes(await mayChange(ctx, method)) }
  if (method.type === 'self') {
    const { opens_at, closes_at, welcome_text, ...own } = await joining.selfSettings(ctx, course)
    return {
      ...common,
      ...own,
      type: 'self' as const,
      allow_new: course.self_enrolment,
      key: course.enrolment_key ? decrypt(course.enrolment_key) : '',
      opens_at: await time.forInput(ctx, fromText(opens_at)),
      closes_at: await time.forInput(ctx, fromText(closes_at)),
      welcome_text: welcome_text ?? '',
    }
  }
  if (method.type === 'guest') return { ...common, type: 'guest' as const, password: String(guests.methodSettings(method).password ?? '') }
  if (method.type === 'manual') conflict('This way into the course has no settings.')
  const { cohort_id, role, group_id } = guests.methodSettings(method) as CohortSettings
  return { ...common, type: 'cohort' as const, cohort_id, role, group_id }
}

/** UTC, as Noodle 1 wrote it. */
const fromText = (text: string | null): Date | null => (text === null ? null : new Date(`${text.replace(' ', 'T')}Z`))
const toText = (moment: Date | null): string | null => (moment === null ? null : moment.toISOString().slice(0, 19).replace('T', ' '))

/** Does something to the methods while nobody else can. The rows that every course has are there. */
const change = <Value>(ctx: Context, courseId: number, work: (ctx: Context, methods: Row[], course: Course) => Promise<Value>): Promise<Value> =>
  inTransaction(ctx, async (ctx) => {
    const course = found(await ctx.db.selectFrom('courses').selectAll().where('id', '=', courseId).forUpdate().executeTakeFirst())
    const rows = await stored(ctx, courseId)
    const missing = absent(course, rows).map(({ id: _, ...row }) => ({ ...row, created_at: new Date(), updated_at: new Date() }))
    if (missing.length > 0) await ctx.db.insertInto('enrolment_methods').values(missing).execute()
    return work(ctx, missing.length > 0 ? await stored(ctx, courseId) : rows, course)
  })

const pick = (methods: Row[], key: MethodKey): Row => found(methods.find((one) => keyOf(one) === key))

async function save(ctx: Context, method: Row, values: { name?: string | null; enabled: boolean; settings?: Record<string, unknown> }): Promise<void> {
  const { settings, ...plain } = values
  await ctx.db
    .updateTable('enrolment_methods')
    .set({ ...plain, ...(settings && { settings: encrypt(JSON.stringify(settings)) }), updated_at: new Date() })
    .where('id', '=', method.id)
    .execute()
  await spread(ctx, method, values.enabled)
  ctx.memo.clear()
  // Keys and passwords are secrets: the log says that the method changed, never how.
  await log(ctx, 'updated', method, { enabled: values.enabled })
}

const log = (ctx: Context, what: 'created' | 'updated' | 'deleted', method: Pick<Row, 'id' | 'course_id' | 'type'>, more: Record<string, unknown> = {}) =>
  audit(ctx, `enrolment_method.${what}`, { subject: what === 'deleted' ? null : ['enrolment_method', method.id], courseId: method.course_id, data: { type: method.type, ...more } })

/** People stay listed when their method is off, but it gives them no access. */
const spread = (ctx: Context, method: Pick<Row, 'id' | 'course_id' | 'type'>, enabled: boolean) =>
  ctx.db
    .updateTable('enrolments')
    .set({ method_enabled: enabled, updated_at: new Date() })
    .where('course_id', '=', method.course_id)
    .where('method', '=', method.type)
    .where('method_enabled', '!=', enabled)
    .$if(method.type === 'cohort', (query) => query.where('method_id', '=', method.id))
    .execute()

export const switchMethod = (ctx: Context, courseId: number, key: MethodKey, enabled: boolean): Promise<void> =>
  change(ctx, courseId, async (ctx, methods, course) => {
    const method = pick(methods, key)
    allow(await mayChange(ctx, method))
    if (method.enabled === enabled) return
    await save(ctx, method, { enabled })
    if (method.type === 'self') {
      // Switching it on is an offer to join. Without a key it would let nobody in.
      const needsKey = enabled && !course.enrolment_key && !guests.methodSettings(method).keyless
      await changeCourse(ctx, courseId, { self_enrolment: enabled, ...(needsKey && { enrolment_key: newKey() }) })
    }
    if (method.type === 'cohort') await syncCohorts(ctx, method.id)
  })

export const moveMethod = (ctx: Context, courseId: number, key: MethodKey, step: -1 | 1): Promise<void> =>
  change(ctx, courseId, async (ctx, methods) => {
    const from = methods.indexOf(pick(methods, key))
    const [one, other] = [methods[from], methods[from + step]]
    if (!one || !other) return
    const order = methods.with(from, other).with(from + step, one)
    for (const [position, { id }] of order.entries()) await ctx.db.updateTable('enrolment_methods').set({ position }).where('id', '=', id).execute()
  })

export const saveSelf = (ctx: Context, courseId: number, form: z.output<typeof selfForm>): Promise<void> =>
  change(ctx, courseId, async (ctx, methods) => {
    const opens = await time.toUtc(ctx, form.opens_at ?? null, 'opens_at')
    const closes = await time.toUtc(ctx, form.closes_at ?? null, 'closes_at')
    if (opens && closes && closes <= opens) fieldErrors({ closes_at: 'The end must be after the start.' })
    // Capitals and small letters count as the same, so the key is kept in capitals.
    const key = form.key.toUpperCase() || null
    if (key !== null) {
      const groups = await ctx.db.selectFrom('groups').select('enrolment_key').where('course_id', '=', courseId).where('enrolment_key', 'is not', null).execute()
      if (groups.some((group) => decrypt(group.enrolment_key ?? '') === key)) fieldErrors({ key: 'A group uses this key already. Choose another.' })
    }
    const method = pick(methods, 'self')
    if (form.enabled !== method.enabled) allow(await mayChange(ctx, method))

    await save(ctx, method, {
      name: form.name,
      enabled: form.enabled,
      settings: {
        keyless: form.keyless,
        group_keys: form.group_keys,
        duration_days: form.duration_days ?? null,
        notify: form.notify,
        notify_days: form.notify_days,
        opens_at: toText(opens),
        closes_at: toText(closes),
        max_people: form.max_people ?? 0,
        welcome: form.welcome,
        welcome_text: form.welcome_text?.trim() || null,
      } satisfies typeof joining.selfDefaults,
    })
    await changeCourse(ctx, courseId, { self_enrolment: form.enabled && form.allow_new, enrolment_key: key })
  })

export const saveGuest = (ctx: Context, courseId: number, form: z.output<typeof guestForm>): Promise<void> =>
  change(ctx, courseId, async (ctx, methods) => {
    const method = pick(methods, 'guest')
    allow(await mayChange(ctx, method))
    await save(ctx, method, { name: form.name, enabled: form.enabled, settings: { password: form.password || null } })
  })

/** id null: a new one. */
export const saveCohort = (ctx: Context, courseId: number, id: number | null, form: z.output<typeof cohortForm>): Promise<void> =>
  change(ctx, courseId, async (ctx, methods, course) => {
    const { name, enabled, ...settings } = form
    if (!(await cohortsFor(ctx)).some((cohort) => cohort.id === form.cohort_id)) fieldErrors({ cohort_id: 'Choose a cohort.' })
    if (!(await rolesToGive(ctx, course)).includes(form.role)) fieldErrors({ role: 'You may not give this role.' })
    if (form.group_id !== null) {
      const group = await ctx.db.selectFrom('groups').select('id').where('id', '=', form.group_id).where('course_id', '=', courseId).executeTakeFirst()
      if (!group) fieldErrors({ group_id: 'Choose a group.' })
    }

    if (id === null) {
      const position = 1 + Math.max(...methods.map((method) => method.position))
      const values = { course_id: courseId, type: 'cohort', name, position, settings: encrypt(JSON.stringify(settings)), created_at: new Date(), updated_at: new Date() }
      const added = await ctx.db.insertInto('enrolment_methods').values(values).returningAll().executeTakeFirstOrThrow()
      await log(ctx, 'created', added)
      return syncCohorts(ctx, added.id)
    }
    const method = pick(methods, id)
    allow(await mayChange(ctx, method))
    await save(ctx, method, { name, enabled, settings })
    await syncCohorts(ctx, method.id)
  })

/** Only cohorts can go, because every course keeps the other three. The people it brought in leave the course. */
export const deleteCohort = (ctx: Context, courseId: number, id: number): Promise<void> =>
  change(ctx, courseId, async (ctx, methods) => {
    const method = pick(methods, id)
    allow(await mayChange(ctx, method))
    const inside = await ctx.db.selectFrom('enrolments').select('id').where('course_id', '=', courseId).where('method_id', '=', method.id).where('ended_at', 'is', null).execute()
    await endEnrolments(
      ctx,
      courseId,
      inside.map((row) => row.id),
    )
    await ctx.db.updateTable('enrolments').set({ method_id: null }).where('method_id', '=', method.id).execute()
    await ctx.db.deleteFrom('enrolment_methods').where('id', '=', method.id).execute()
    await log(ctx, 'deleted', method)
  })

/**
 * Turning self enrolment on in the settings of the course turns the method on, too, unless that would let teachers
 * back in: only site managers make or unmake teachers, and they can switch it on here.
 */
export async function followCourse(ctx: Context, courseId: number): Promise<void> {
  const method = await ctx.db
    .updateTable('enrolment_methods')
    .set({ enabled: true, updated_at: new Date() })
    .where('course_id', '=', courseId)
    .where('type', '=', 'self')
    .where('enabled', '=', false)
    .where((e) => e.exists(e.selectFrom('courses').select('courses.id').where('courses.id', '=', courseId).where('courses.self_enrolment', '=', true)))
    .where((e) =>
      e.not(
        e.exists(
          e
            .selectFrom('enrolments')
            .select('enrolments.id')
            .where('course_id', '=', courseId)
            .where('method', '=', 'self')
            .where('role', '=', 'teacher')
            .where('ended_at', 'is', null),
        ),
      ),
    )
    .returningAll()
    .executeTakeFirst()
  if (!method) return
  await spread(ctx, method, true)
  ctx.memo.clear()
}

/** Members of a cohort get in. Whoever leaves it is suspended, and is back when they return to it. */
export async function syncCohorts(ctx: Context, only?: number): Promise<void> {
  const rows = await ctx.db
    .selectFrom('enrolment_methods')
    .innerJoin('courses', 'courses.id', 'enrolment_methods.course_id')
    .select(['enrolment_methods.id as method_id', 'enrolment_methods.settings', 'courses.id', 'courses.title', 'courses.is_published', 'courses.starts_at'])
    .where('enrolment_methods.type', '=', 'cohort')
    .where('enrolment_methods.enabled', '=', true)
    .where('courses.deleted_at', 'is', null)
    .$if(only !== undefined, (query) => query.where('enrolment_methods.id', '=', only as number))
    .orderBy('enrolment_methods.id')
    .execute()
  if (rows.length === 0) return
  const methods = rows.map(({ settings, method_id, ...course }) => ({ method_id, course, ...(guests.methodSettings({ settings }) as CohortSettings) }))
  const wanted = sql`unnest(
    ${methods.map((one) => one.method_id)}::bigint[], ${methods.map((one) => one.course.id)}::bigint[], ${methods.map((one) => one.cohort_id)}::bigint[]
  ) as wanted (method_id, course_id, cohort_id)`

  // Of everyone at once, because on nearly every run there is nothing to do.
  const { rows: missing } = await sql<{ method_id: number; user_id: number }>`
    select wanted.method_id, users.id as user_id
    from ${wanted}
    join cohort_members on cohort_members.cohort_id = wanted.cohort_id
    join users on users.id = cohort_members.user_id and users.suspended_at is null and users.erased_at is null
    where not exists (select from enrolments where enrolments.course_id = wanted.course_id and enrolments.user_id = users.id and enrolments.ended_at is null)
    order by users.id`.execute(ctx.db)
  const comes = Map.groupBy(missing, (row) => row.method_id)
  const groups = await ctx.db
    .selectFrom('groups')
    .selectAll()
    .where('id', '=', oneOf(methods.flatMap((one) => (comes.has(one.method_id) && one.group_id !== null ? [one.group_id] : []))))
    .execute()
  for (const { method_id, course, role, group_id } of methods) {
    const people = comes.get(method_id)
    if (!people) continue
    await inTransaction(ctx, async (ctx) => {
      const added = await enrol(
        ctx,
        course,
        people.map((row) => row.user_id),
        role,
        { method: 'cohort', methodId: method_id },
      )
      const group = groups.find((one) => one.id === group_id && one.course_id === course.id)
      if (group && added.length > 0) await addMembers(ctx, group, added)
    })
  }

  type Turned = Pick<Selectable<DB['enrolments']>, 'id' | 'user_id' | 'course_id' | 'status' | 'starts_at' | 'ends_at'>
  const { rows: turned } = await sql<Turned>`
    select enrolments.id, enrolments.user_id, enrolments.course_id, enrolments.status, enrolments.starts_at, enrolments.ends_at
    from ${wanted}
    join enrolments on enrolments.method_id = wanted.method_id and enrolments.ended_at is null
    where (enrolments.status = 'active') <> exists (
      select from cohort_members where cohort_members.cohort_id = wanted.cohort_id and cohort_members.user_id = enrolments.user_id)`.execute(ctx.db)
  for (const enrolment of turned) {
    await inTransaction(ctx, (ctx) => changeEnrolment(ctx, enrolment, { status: enrolment.status === 'active' ? 'suspended' : 'active', starts_at: null, ends_at: null }))
  }
}
