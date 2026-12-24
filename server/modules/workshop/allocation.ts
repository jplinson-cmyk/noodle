import type { AllocationOptions, AllocationResult } from '../../../shared/workshop.ts'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { groupMode, groupsIn } from '../../core/groups.ts'
import { oneOf } from '../../core/standing.ts'
import { deleteAssessments } from './submissions.ts'
import { assessmentsIn, type Place, type Submission, studentsOf } from './workshop.ts'

/** Who assesses whose work. An allocation is an assessment that is not done yet. Callers ask for the right first. */

/** False when this person assesses the work already. */
export async function allocate(ctx: Context, { course }: Place, submission: Pick<Submission, 'id'>, reviewerId: number): Promise<boolean> {
  return inTransaction(ctx, async (ctx) => {
    const added = await ctx.db
      .insertInto('workshop_assessments')
      .values({ workshop_submission_id: submission.id, user_id: reviewerId })
      .onConflict((row) => row.columns(['workshop_submission_id', 'user_id']).doNothing())
      .returning('id')
      .executeTakeFirst()
    if (!added) return false
    await audit(ctx, 'workshop.allocated', { subject: ['workshop_submission', submission.id], courseId: course.id, data: { reviewer_id: reviewerId } })
    return true
  })
}

/** Also deletes what the person already wrote about the submission. */
export async function deallocate(ctx: Context, { course }: Place, one: { id: number; workshop_submission_id: number; user_id: number }): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    await deleteAssessments(ctx, [one.id])
    await audit(ctx, 'workshop.deallocated', { subject: ['workshop_submission', one.workshop_submission_id], courseId: course.id, data: { reviewer_id: one.user_id } })
  })
}

function shuffled(ids: number[]): number[] {
  const list = [...ids]
  for (let index = list.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1))
    ;[list[index], list[other]] = [list[other] as number, list[index] as number]
  }
  return list
}

type Pairing = Pick<AllocationOptions, 'per' | 'count'> & {
  /** In the order in which they get their turn. */
  people: number[]
  authors: number[]
  reviewers: number[]
  /** Who assesses whom already. */
  taken: [author: number, reviewer: number][]
  fits: (author: number, reviewer: number) => boolean
}

/**
 * Shares out the work evenly: one review each at a time, going round the same circle, so nobody gets much more than anyone else.
 * missing: reviews nobody could be found for.
 */
export function pair({ per, count, people, authors, reviewers, taken, fits }: Pairing): { pairs: [author: number, reviewer: number][]; missing: number } {
  const place = new Map(people.map((id, index) => [id, index]))
  const [received, given] = [new Map(people.map((id) => [id, 0])), new Map(people.map((id) => [id, 0]))]
  const known = new Set<string>()
  const add = (author: number, reviewer: number) => {
    known.add(`${author} ${reviewer}`)
    // One's own work is not one of the reviews that were asked for.
    if (author === reviewer || !received.has(author) || !given.has(reviewer)) return
    received.set(author, (received.get(author) ?? 0) + 1)
    given.set(reviewer, (given.get(reviewer) ?? 0) + 1)
  }
  for (const [author, reviewer] of taken) add(author, reviewer)

  const bySubmission = per === 'submission'
  const [persons, others] = bySubmission ? [authors, reviewers] : [reviewers, authors]
  const [has, load] = bySubmission ? [received, given] : [given, received]
  const pairs: [number, number][] = []
  let missing = 0

  for (let round = 1; round <= count; round++) {
    for (const person of persons) {
      if ((has.get(person) ?? 0) >= round) continue
      const from = place.get(person) ?? 0
      let next: { pair: [number, number]; order: number } | null = null
      for (const other of others) {
        const pair: [number, number] = bySubmission ? [person, other] : [other, person]
        if (person === other || known.has(pair.join(' ')) || !fits(...pair)) continue
        const order = (load.get(other) ?? 0) * people.length + (((place.get(other) ?? 0) - from + people.length) % people.length)
        if (next === null || order < next.order) next = { pair, order }
      }
      if (next === null) missing++
      else {
        add(...next.pair)
        pairs.push(next.pair)
      }
    }
  }
  return { pairs, missing }
}

/** What was allocated before counts towards the number asked for, so running it again only fills the gaps. Hold the workshop for a change first. */
export async function allocateAtRandom(ctx: Context, { activity, course, workshop }: Place, options: AllocationOptions): Promise<AllocationResult> {
  return inTransaction(ctx, async (ctx) => {
    const people = shuffled((await studentsOf(ctx, course.id).select('users.id').execute()).map((one) => one.id))
    const work = await ctx.db
      .selectFrom('workshop_submissions')
      .select(['id', 'user_id'])
      .where('activity_id', '=', activity.id)
      .where('example_number', '=', 0)
      .where('user_id', '=', oneOf(people))
      .execute()
    const workOf = new Map(work.map((one) => [one.user_id, one.id]))

    if (options.replace) {
      const open = await assessmentsIn(ctx, activity.id)
        .select('workshop_assessments.id')
        .where('workshop_submissions.user_id', '=', oneOf(people))
        .where('assessed_at', 'is', null)
        .execute()
      await deleteAssessments(
        ctx,
        open.map((one) => one.id),
      )
    }
    const old = await assessmentsIn(ctx, activity.id)
      .select(['workshop_submissions.user_id as author', 'workshop_assessments.user_id as reviewer'])
      .where('workshop_submissions.user_id', '=', oneOf(people))
      .execute()

    const members = await ctx.db
      .selectFrom('group_members')
      .select(['user_id', 'group_id'])
      .where('group_id', '=', oneOf((await groupsIn(ctx, activity)).map((group) => group.id)))
      .execute()
    const groups = Map.groupBy(members, (member) => member.user_id)
    const separate = groupMode(activity, course) === 'separate'
    const fits = (author: number, reviewer: number): boolean => {
      const [theirs, own] = [groups.get(author) ?? [], groups.get(reviewer) ?? []]
      const shared = theirs.some((one) => own.some((other) => other.group_id === one.group_id))
      // With separate groups, people without a group are together too.
      return separate ? shared || (theirs.length === 0 && own.length === 0) : !(options.other_groups && shared)
    }

    const authors = people.filter((id) => workOf.has(id))
    const taken = old.map((one): [number, number] => [one.author, one.reviewer])
    const { pairs, missing } = pair({ ...options, people, authors, reviewers: options.without_submission ? people : authors, taken, fits })
    if (options.self && workshop.self_assessment)
      pairs.push(...authors.filter((id) => !taken.some(([author, reviewer]) => author === id && reviewer === id)).map((id): [number, number] => [id, id]))

    const rows = pairs.map(([author, reviewer]) => ({ workshop_submission_id: workOf.get(author) as number, user_id: reviewer }))
    for (let from = 0; from < rows.length; from += 1000)
      await ctx.db
        .insertInto('workshop_assessments')
        .values(rows.slice(from, from + 1000))
        .execute()

    const result = { added: rows.length, missing }
    await audit(ctx, 'workshop.allocated', { subject: ['activity', activity.id], courseId: course.id, data: result })
    return result
  })
}
