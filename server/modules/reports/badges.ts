import { type SqlBool, sql } from 'kysely'
import { parseTags } from '../../../shared/accounts.ts'
import type { BadgeCriteria } from '../../../shared/course.ts'
import { type BadgeForm, type BadgeStatus, badgePictureMb, badgePictures } from '../../../shared/reports.ts'
import type { Course } from '../../core/activities.ts'
import { hiddenIds } from '../../core/availability.ts'
import { type Badge, giveBadge, reviewBadges } from '../../core/badges.ts'
import { inTransaction, type PersonContext } from '../../core/context.ts'
import { conflict, fieldErrors, found, missing } from '../../core/errors.ts'
import { files } from '../../core/files.ts'
import { settings } from '../../core/settings.ts'
import { isCurrent, oneOf, visibleToStudents } from '../../core/standing.ts'
import { contains } from '../../core/text.ts'
import { allow, isYes, badge as rights } from '../../rights/index.ts'

/** Badges of a course and of the whole site. Who has earned one, core/badges.ts finds out. */

type Place = Pick<Course, 'id' | 'code'> | null
const criteriaOf = ({ criteria }: Pick<Badge, 'criteria'>) => (criteria ?? {}) as BadgeCriteria

/** The address of the picture of each badge. */
async function picturesOf(ctx: PersonContext, badgeIds: number[]): Promise<Map<number, string>> {
  const rows = await files.of(ctx, 'badge', badgeIds, 'badge')
  return new Map(rows.map((file) => [file.attachable_id, files.url(file)]))
}

// ---- How to earn it

/** The names of the activities these badges ask for: everything for who runs the badge, for others what they may know of. */
async function titlesOf(ctx: PersonContext, badges: Pick<Badge, 'criteria'>[], runs: boolean): Promise<Map<number, string>> {
  const wanted = badges.flatMap((badge) => criteriaOf(badge).activities ?? [])
  if (wanted.length === 0) return new Map()
  const query = ctx.db.selectFrom('activities').select(['id', 'title']).where('id', '=', oneOf(wanted)).where('deleted_at', 'is', null)
  const rows = await (runs ? query : query.where(visibleToStudents()).where(sql<SqlBool>`activities.id <> all(${await hiddenIds(ctx, ctx.user.id)}::bigint[])`)).execute()
  return new Map(rows.map((row) => [row.id, row.title]))
}

function inWords(badge: Pick<Badge, 'criteria'>, titles: Map<number, string>): string[] {
  const { course, activities = [], all = true, manual } = criteriaOf(badge)
  const names = activities.flatMap((id) => titles.get(id) ?? [])
  return [
    ...(course ? ['Complete the course.'] : []),
    ...(names.length > 0 ? [`Complete ${all ? 'all' : 'any'} of these: ${names.join(', ')}.`] : []),
    ...(manual ? ['A teacher or site manager gives it by hand.'] : []),
  ]
}

// ---- The badges of one person

const mine = (ctx: PersonContext) =>
  ctx.db
    .selectFrom('badge_awards')
    .innerJoin('badges', 'badges.id', 'badge_awards.badge_id')
    .leftJoin('courses', (join) => join.onRef('courses.id', '=', 'badges.course_id').on('courses.deleted_at', 'is', null))
    .where('badge_awards.user_id', '=', ctx.user.id)

const minePerPage = 24

export async function readMine(ctx: PersonContext, search: string, page: number) {
  const query = search ? mine(ctx).where(contains<'badges'>('badges.name', search) as never) : mine(ctx)
  const [rows, { total }, site] = await Promise.all([
    query
      .select(['badge_awards.id', 'badge_awards.hash', 'badge_awards.awarded_at', 'badge_awards.is_public', 'badges.id as badge_id', 'badges.name', 'courses.title as course'])
      .orderBy('badge_awards.awarded_at', 'desc')
      .orderBy('badge_awards.id', 'desc')
      .limit(minePerPage)
      .offset((page - 1) * minePerPage)
      .execute(),
    query.select((e) => e.fn.countAll<number>().as('total')).executeTakeFirstOrThrow(),
    settings.get(ctx, 'site_name'),
  ])
  const pictures = await picturesOf(
    ctx,
    rows.map((row) => row.badge_id),
  )
  return {
    total: Number(total),
    perPage: minePerPage,
    badges: rows.map(({ badge_id, course, awarded_at, is_public, ...row }) => ({
      ...row,
      picture: pictures.get(badge_id) ?? null,
      issuer: course ?? site,
      at: awarded_at,
      isPublic: is_public,
    })),
  }
}

export async function showMine(ctx: PersonContext, id: number, isPublic: boolean): Promise<void> {
  const { numUpdatedRows } = await ctx.db
    .updateTable('badge_awards')
    .set({ is_public: isPublic, updated_at: new Date() })
    .where('id', '=', id)
    .where('user_id', '=', ctx.user.id)
    .executeTakeFirst()
  if (!numUpdatedRows) missing()
}

/** A badge somebody holds. A private one is not there for anyone but its holder and the people who run the badge. */
export async function readAward(ctx: PersonContext, hash: string) {
  const award = found(
    await ctx.db
      .selectFrom('badge_awards')
      .innerJoin('users', 'users.id', 'badge_awards.user_id')
      .select(['badge_awards.badge_id', 'badge_awards.user_id', 'badge_awards.awarded_at', 'badge_awards.is_public', 'users.name', 'users.erased_at'])
      .where('badge_awards.hash', '=', hash)
      .executeTakeFirst(),
  )
  const badge = await ctx.db.selectFrom('badges').selectAll().where('id', '=', award.badge_id).executeTakeFirstOrThrow()
  const [isMine, runs] = [award.user_id === ctx.user.id, isYes(await rights.manage(ctx, badge))]
  if (!award.is_public && !isMine && !runs) missing()

  const [course, titles, pictures] = await Promise.all([courseOf(ctx, badge), titlesOf(ctx, [badge], runs), picturesOf(ctx, [badge.id])])
  return {
    name: badge.name,
    description: badge.description,
    tags: (badge.tags ?? []) as string[],
    picture: pictures.get(badge.id) ?? null,
    isEnded: badge.status === 'inactive',
    isMine,
    to: award.erased_at ? null : award.name,
    issuer: course?.title ?? (await settings.get(ctx, 'site_name')),
    at: award.awarded_at,
    ways: inWords(badge, titles),
  }
}

/** Nothing for a badge of the site, or when the course is deleted. */
const courseOf = async (ctx: PersonContext, { course_id }: Pick<Badge, 'course_id'>) =>
  course_id === null
    ? null
    : ((await ctx.db.selectFrom('courses').select(['id', 'code', 'title']).where('id', '=', course_id).where('deleted_at', 'is', null).executeTakeFirst()) ?? null)

// ---- The list

/** Learners see only badges they can earn. Ask for the course, or for rights.create of the site, first. */
export async function readList(ctx: PersonContext, course: Course | null) {
  const manages = isYes(await rights.create(ctx, course))
  const badges = await ctx.db
    .selectFrom('badges')
    .selectAll('badges')
    .select((e) => e.selectFrom('badge_awards').whereRef('badge_awards.badge_id', '=', 'badges.id').select(e.fn.countAll<number>().as('n')).as('recipients'))
    .where('course_id', course ? '=' : 'is', course ? course.id : null)
    .$if(!manages, (all) => all.where('status', '=', 'active'))
    .orderBy('name')
    .orderBy('id')
    .execute()
  const ids = badges.map((badge) => badge.id)
  const [titles, pictures, held] = await Promise.all([
    titlesOf(ctx, badges, manages),
    picturesOf(ctx, ids),
    ctx.db.selectFrom('badge_awards').select(['badge_id', 'hash']).where('user_id', '=', ctx.user.id).where('badge_id', '=', oneOf(ids)).execute(),
  ])
  const own = new Map(held.map((award) => [award.badge_id, award.hash]))
  return {
    course: course && { id: course.id, code: course.code },
    manages,
    badges: badges.map((badge) => ({
      id: badge.id,
      name: badge.name,
      description: badge.description.length > 200 ? `${badge.description.slice(0, 200).trimEnd()}...` : badge.description,
      picture: pictures.get(badge.id) ?? null,
      ways: inWords(badge, titles),
      /** The address of their own. */
      own: own.get(badge.id) ?? null,
      details: manages ? { status: badge.status as BadgeStatus, recipients: Number(badge.recipients) } : null,
    })),
  }
}

// ---- Making and changing one

/** The activities that say when somebody has finished them. */
const choices = async (ctx: PersonContext, courseId: number | null) =>
  courseId === null
    ? []
    : ctx.db
        .selectFrom('activities')
        .select(['id as value', 'title as label'])
        .where('course_id', '=', courseId)
        .where('completion_rule', '!=', 'none')
        .where('deleted_at', 'is', null)
        .orderBy('title')
        .orderBy('id')
        .execute()

/** The badge, for who runs it. lock: nobody gets it, and nobody else changes it, until this change is saved. */
async function open(ctx: PersonContext, id: number, lock = false): Promise<Badge> {
  const badge = found(
    await ctx.db
      .selectFrom('badges')
      .selectAll()
      .where('id', '=', id)
      .$if(lock, (one) => one.forUpdate())
      .executeTakeFirst(),
  )
  allow(await rights.manage(ctx, badge))
  return badge
}

const isHeld = async (ctx: PersonContext, badge: Badge): Promise<boolean> =>
  (await ctx.db.selectFrom('badge_awards').select('id').where('badge_id', '=', badge.id).limit(1).executeTakeFirst()) !== undefined
/** People who have it must all have earned it the same way. */
const isLocked = async (ctx: PersonContext, badge: Badge): Promise<boolean> => badge.status === 'active' || (await isHeld(ctx, badge))
const canGive = (badge: Badge): boolean => badge.status === 'active' && criteriaOf(badge).manual === true

export async function readNew(ctx: PersonContext, course: Place) {
  const values: BadgeForm = {
    name: '',
    description: '',
    tags: '',
    image: null,
    manual: true,
    finish_course: false,
    activities: [],
    needs: 'all',
    message_subject: '',
    message_body: '',
  }
  return { course: course && { id: course.id, code: course.code }, choices: await choices(ctx, course?.id ?? null), values }
}

export async function readBadge(ctx: PersonContext, id: number) {
  const badge = await open(ctx, id)
  const [course, all, pictures, held] = await Promise.all([courseOf(ctx, badge), choices(ctx, badge.course_id), picturesOf(ctx, [id]), isHeld(ctx, badge)])
  const criteria = criteriaOf(badge)
  const values: BadgeForm = {
    name: badge.name,
    description: badge.description,
    tags: ((badge.tags ?? []) as string[]).join(', '),
    image: null,
    manual: criteria.manual ?? false,
    finish_course: criteria.course ?? false,
    // One that was deleted, or that no longer records completion, is not in the list to take away.
    activities: (criteria.activities ?? []).filter((id) => all.some((choice) => choice.value === id)),
    needs: (criteria.all ?? true) ? 'all' : 'any',
    message_subject: badge.message_subject ?? '',
    message_body: badge.message_body ?? '',
  }
  return {
    course: course && { id: course.id, code: course.code },
    choices: all,
    name: badge.name,
    isActive: badge.status === 'active',
    picture: pictures.get(id) ?? null,
    isHeld: held,
    isLocked: badge.status === 'active' || held,
    canGive: canGive(badge),
    values,
  }
}

const textsOf = ({ name, description, tags, message_subject, message_body }: BadgeForm) => {
  const words = parseTags(tags ?? null)
  return {
    name,
    description,
    tags: words.length > 0 ? JSON.stringify(words) : null,
    message_subject: message_subject || null,
    message_body: message_body || null,
    updated_at: new Date(),
  }
}

async function waysOf(ctx: PersonContext, courseId: number | null, form: BadgeForm): Promise<string> {
  const known = new Set((await choices(ctx, courseId)).map((choice) => choice.value))
  if (form.activities.some((id) => !known.has(id))) fieldErrors({ activities: 'Choose activities from the list.' })
  const criteria: BadgeCriteria = { manual: form.manual, course: courseId !== null && form.finish_course, activities: [...new Set(form.activities)], all: form.needs === 'all' }
  return JSON.stringify(criteria)
}

const noPicture = 'Choose an image.'
const keepPicture = (ctx: PersonContext, id: number, upload: string) =>
  files.store(ctx, { to: ['badge', id], collection: 'badge', upload, only: badgePictures, maxKb: badgePictureMb * 1024, field: 'image' })

/** Ask rights.create first. */
export const createBadge = (ctx: PersonContext, course: Place, form: BadgeForm): Promise<{ id: number }> =>
  inTransaction(ctx, async (ctx) => {
    if (!form.image) fieldErrors({ image: noPicture })
    const badge = await ctx.db
      .insertInto('badges')
      .values({ ...textsOf(form), course_id: course?.id ?? null, created_by: ctx.user.id, status: 'draft', criteria: await waysOf(ctx, course?.id ?? null, form) })
      .returning('id')
      .executeTakeFirstOrThrow()
    await keepPicture(ctx, badge.id, form.image)
    return badge
  })

export const saveBadge = (ctx: PersonContext, id: number, form: BadgeForm): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    const badge = await open(ctx, id, true)
    const before = await files.of(ctx, 'badge', id, 'badge')
    if (!form.image && before.length === 0) fieldErrors({ image: noPicture })
    await ctx.db
      .updateTable('badges')
      .set({ ...textsOf(form), ...(!(await isLocked(ctx, badge)) && { criteria: await waysOf(ctx, badge.course_id, form) }) })
      .where('id', '=', id)
      .execute()
    if (!form.image) return
    await keepPicture(ctx, id, form.image)
    await files.remove(ctx, ...before)
  })

export const switchBadge = (ctx: PersonContext, id: number, on: boolean): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    const badge = await open(ctx, id, true)
    if (on) {
      const { manual, course, activities = [] } = criteriaOf(badge)
      const known = await choices(ctx, badge.course_id)
      if (!manual && !course && !known.some((choice) => activities.includes(choice.value))) fieldErrors({ manual: 'Choose at least one way to earn this badge and save it first.' })
    }
    await ctx.db
      .updateTable('badges')
      .set({ status: on ? 'active' : 'inactive', updated_at: new Date() })
      .where('id', '=', id)
      .execute()
    // Some have done already what it asks for.
    if (on) await reviewBadges(ctx, { badgeId: id })
  })

export const deleteBadge = (ctx: PersonContext, id: number): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    const badge = await open(ctx, id, true)
    if (await isHeld(ctx, badge)) conflict('Somebody has this badge, so it cannot be deleted. Switch it off instead.')
    await files.remove(ctx, ...(await files.of(ctx, 'badge', id)))
    await ctx.db.deleteFrom('badges').where('id', '=', id).execute()
  })

// ---- Who has it

const recipientsPerPage = 25

export async function readRecipients(ctx: PersonContext, id: number, page: number) {
  await open(ctx, id)
  const awards = ctx.db.selectFrom('badge_awards').innerJoin('users', 'users.id', 'badge_awards.user_id').where('badge_awards.badge_id', '=', id)
  const [rows, { total }] = await Promise.all([
    awards
      .select(['badge_awards.id', 'badge_awards.hash', 'badge_awards.awarded_at', 'badge_awards.awarded_by', 'users.name', 'users.erased_at'])
      .orderBy('badge_awards.awarded_at', 'desc')
      .orderBy('badge_awards.id', 'desc')
      .limit(recipientsPerPage)
      .offset((page - 1) * recipientsPerPage)
      .execute(),
    awards.select((e) => e.fn.countAll<number>().as('total')).executeTakeFirstOrThrow(),
  ])
  return {
    total: Number(total),
    perPage: recipientsPerPage,
    people: rows.map(({ id, hash, awarded_at, awarded_by, name, erased_at }) => ({
      id,
      hash,
      name: erased_at ? 'Deleted user' : name,
      at: awarded_at,
      /** One that was earned would only return at the next check. */
      canTakeBack: awarded_by !== null,
    })),
  }
}

/** Who can be given it by hand: students of the course, or everybody for a badge of the site, unless they have it. */
const candidates = (ctx: PersonContext, badge: Badge) =>
  ctx.db
    .selectFrom('users')
    .select(['users.id', 'users.name'])
    .where('users.suspended_at', 'is', null)
    .where('users.erased_at', 'is', null)
    .where((e) => e.not(e.exists(e.selectFrom('badge_awards').select('id').where('badge_id', '=', badge.id).whereRef('badge_awards.user_id', '=', 'users.id'))))
    .$if(badge.course_id !== null, (all) =>
      all.where((e) =>
        e.exists(
          e
            .selectFrom('enrolments')
            .select('enrolments.id')
            .whereRef('enrolments.user_id', '=', 'users.id')
            .where('enrolments.course_id', '=', badge.course_id)
            .where('enrolments.role', '=', 'student')
            .where(isCurrent()),
        ),
      ),
    )

export async function findCandidates(ctx: PersonContext, id: number, search: string) {
  const badge = await open(ctx, id)
  if (!canGive(badge)) return []
  return candidates(ctx, badge).where(contains<'users'>('users.name', search)).orderBy('users.name').orderBy('users.id').limit(10).execute()
}

export const give = (ctx: PersonContext, id: number, userId: number): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    const badge = await open(ctx, id, true)
    if (!canGive(badge)) conflict('This badge cannot be given by hand now.')
    const person = found(await candidates(ctx, badge).where('users.id', '=', userId).executeTakeFirst())
    await giveBadge(ctx, badge, [person.id], ctx.user.id)
  })

export async function takeBack(ctx: PersonContext, id: number, awardId: number): Promise<void> {
  await open(ctx, id)
  const award = found(await ctx.db.selectFrom('badge_awards').select('awarded_by').where('id', '=', awardId).where('badge_id', '=', id).executeTakeFirst())
  if (award.awarded_by === null) conflict('This person earned the badge, so it cannot be taken back.')
  await ctx.db.deleteFrom('badge_awards').where('id', '=', awardId).execute()
}
