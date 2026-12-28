import { type GroupForm, keyLength } from '../../../shared/groups.ts'
import type { Course } from '../../core/activities.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { conflict, fieldErrors, found } from '../../core/errors.ts'
import { files } from '../../core/files.ts'
import { changeGroup, courseChoices, createGroup, deleteGroup, type Group } from '../../core/groups.ts'
import { decrypt } from '../../core/secret.ts'
import { oneOf } from '../../core/standing.ts'
import { isYes, course as rights } from '../../rights/index.ts'

/** What every page of the groups needs to know about its course. */
export const head = async (ctx: Context, course: Course) => ({ id: course.id, code: course.code, mayManage: isYes(await rights.manageGroups(ctx, course)) })

/** The groups the reader may see, and who is in the chosen one. A group they cannot choose counts as none chosen. */
export async function readGroups(ctx: Context, course: Course, chosen: number) {
  const groups = await courseChoices(ctx, course)
  const open = groups.find((group) => group.id === chosen) ?? groups[0]
  const [counts, members] = await Promise.all([
    ctx.db
      .selectFrom('group_members')
      .select(['group_id', ({ fn }) => fn.countAll().as('members')])
      .where('group_id', '=', oneOf(groups.map((group) => group.id)))
      .groupBy('group_id')
      .execute(),
    ctx.db
      .selectFrom('group_members')
      .innerJoin('users', 'users.id', 'group_members.user_id')
      .leftJoin('enrolments', (join) => join.onRef('enrolments.user_id', '=', 'users.id').on('enrolments.course_id', '=', course.id))
      .select(['users.id', 'users.name', 'users.avatar_file_id', 'enrolments.role'])
      .where('group_members.group_id', '=', open?.id ?? 0)
      .orderBy('users.name')
      .orderBy('users.id')
      .execute(),
  ])
  const sizes = new Map(counts.map((row) => [row.group_id, Number(row.members)]))
  return {
    course: await head(ctx, course),
    groups: groups.map(({ id, name }) => ({ id, name, members: sizes.get(id) ?? 0 })),
    open: open && {
      id: open.id,
      name: open.name,
      description: open.description,
      members: members.map(({ avatar_file_id, ...member }) => ({ ...member, picture: avatar_file_id === null ? null : files.url({ id: avatar_file_id }) })),
    },
  }
}

export const groupIn = async (ctx: Context, courseId: number, groupId: number): Promise<Group> =>
  found(await ctx.db.selectFrom('groups').selectAll().where('id', '=', groupId).where('course_id', '=', courseId).executeTakeFirst())

const hasMembers = async ({ db }: Context, groupId: number): Promise<boolean> =>
  (await db.selectFrom('group_members').select('id').where('group_id', '=', groupId).limit(1).executeTakeFirst()) !== undefined

/** For the form. The key is in it: a teacher tells it to the group. */
export async function readGroup(ctx: Context, courseId: number, groupId: number) {
  const group = await groupIn(ctx, courseId, groupId)
  const values: GroupForm = {
    name: group.name,
    id_number: group.id_number ?? '',
    description: group.description ?? '',
    messaging: group.messaging,
    visibility: group.visibility as GroupForm['visibility'],
    enrolment_key: group.enrolment_key ? decrypt(group.enrolment_key) : '',
  }
  return { values, hasMembers: await hasMembers(ctx, groupId) }
}

type Taken = Pick<Group, 'id' | 'name' | 'id_number'> & { key: string | null }

/**
 * Does something to the groups while nobody else can: two people could otherwise give one key or one name to two groups.
 * The work gets all groups of the course and the key of the course itself, both keys as people type them.
 */
export const alone = <Value>(ctx: Context, courseId: number, work: (ctx: Context, groups: Taken[], courseKey: string | null) => Promise<Value>): Promise<Value> =>
  inTransaction(ctx, async (ctx) => {
    const course = found(await ctx.db.selectFrom('courses').select('enrolment_key').where('id', '=', courseId).forNoKeyUpdate().executeTakeFirst())
    const groups = await ctx.db.selectFrom('groups').select(['id', 'name', 'id_number', 'enrolment_key']).where('course_id', '=', courseId).execute()
    const plain = (key: string | null) => (key ? decrypt(key) : null)
    return work(
      ctx,
      groups.map(({ enrolment_key, ...group }) => ({ ...group, key: plain(enrolment_key) })),
      plain(course.enrolment_key),
    )
  })

/** "Red" and "red" would be one group to most people. */
export const same = (one: string, other: string): boolean => one.toLowerCase() === other.toLowerCase()

/** Capitals and small letters count as the same, so keys are kept in capitals. */
export const asKey = (typed: string): string | null => typed.trim().toUpperCase() || null
export const isKey = (key: string): boolean => key.length >= keyLength.min && key.length <= keyLength.max

/** groupId null: a new one. Answers with its id. */
export const saveGroup = (ctx: Context, courseId: number, groupId: number | null, form: GroupForm): Promise<number> =>
  alone(ctx, courseId, async (ctx, groups, courseKey) => {
    const before = groupId === null ? null : await groupIn(ctx, courseId, groupId)
    const others = groups.filter((group) => group.id !== groupId)
    const key = asKey(form.enrolment_key)
    const errors: Record<string, string> = {}
    // What an older version let through is no reason to refuse another change.
    if (form.name !== before?.name && others.some((group) => same(group.name, form.name))) errors.name = 'Another group has this name already.'
    if (form.id_number && form.id_number !== before?.id_number && others.some((group) => group.id_number === form.id_number)) {
      errors.id_number = 'Another group uses this ID number already.'
    }
    if (before && form.visibility !== before.visibility && (await hasMembers(ctx, before.id))) errors.visibility = 'This cannot change while the group has members.'
    // Two groups with one key would make the group a learner lands in a matter of luck.
    if (key !== null && (key === courseKey || others.some((group) => group.key === key))) errors.enrolment_key = 'This key is used already in this course. Choose another.'
    if (Object.keys(errors).length > 0) fieldErrors(errors)

    const values = { ...form, id_number: form.id_number || null, description: form.description.trim() ? form.description : null, enrolment_key: key }
    return (before ? await changeGroup(ctx, before.id, values) : await createGroup(ctx, courseId, values)).id
  })

export async function removeGroup(ctx: Context, courseId: number, groupId: number): Promise<void> {
  if (!(await deleteGroup(ctx, await groupIn(ctx, courseId, groupId)))) conflict('This group is still used by an activity, so it cannot be deleted.')
}
