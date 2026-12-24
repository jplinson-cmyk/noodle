import type { Activity } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import { ownDates } from '../../core/own-dates.ts'
import { oneOf } from '../../core/standing.ts'
import type { Quiz } from './rows.ts'

/** The dates and limits of a quiz that hold for one student: their own override, else the kindest of their groups, else the quiz. */
export type Limits = {
  opensAt: Date | null
  dueAt: Date | null
  closesAt: Date | null
  /** Null: no time limit. */
  minutes: number | null
  /** Null: unlimited. */
  attempts: number | null
  /** Scrambled. Any one of them opens the quiz. */
  passwords: string[]
}

type Dated = Pick<Activity, 'id' | 'opens_at' | 'due_at' | 'closes_at'>

/** For many students in three queries. */
export async function limitsFor(ctx: Context, activity: Dated, quiz: Quiz, userIds: number[]): Promise<(userId: number) => Limits> {
  const [dates, overrides] = await Promise.all([
    ownDates(ctx, { activityIds: [activity.id] }, userIds),
    ctx.db
      .selectFrom('quiz_overrides')
      .leftJoin('group_members', 'group_members.group_id', 'quiz_overrides.group_id')
      .select((eb) => [
        eb.fn.coalesce('quiz_overrides.user_id', 'group_members.user_id').as('user_id'),
        'quiz_overrides.group_id',
        'time_limit_minutes',
        'max_attempts',
        'password',
      ])
      .where('activity_id', '=', activity.id)
      .where((eb) => eb(eb.fn.coalesce('quiz_overrides.user_id', 'group_members.user_id'), '=', oneOf(userIds)))
      .execute(),
  ])
  const byPerson = Map.groupBy(overrides, (row) => row.user_id)

  return (userId) => {
    const theirs = byPerson.get(userId) ?? []
    const own = theirs.find((row) => row.group_id === null)
    const groups = theirs.filter((row) => row.group_id !== null)
    // An override says 0 for "no limit", which is the most generous of all.
    const most = (field: 'time_limit_minutes' | 'max_attempts') => {
      const values = groups.map((row) => row[field]).filter((value) => value !== null)
      return values.length === 0 ? null : values.includes(0) ? 0 : Math.max(...values)
    }
    const passwords = groups.flatMap((row) => row.password ?? [])
    const { opens_at: opensAt, due_at, closes_at: closesAt } = dates(activity, userId)

    return {
      opensAt,
      closesAt,
      // From two groups the due date can come from one and the closing date from the other.
      dueAt: due_at && closesAt && due_at > closesAt ? closesAt : due_at,
      minutes: (own?.time_limit_minutes ?? most('time_limit_minutes') ?? quiz.time_limit_minutes) || null,
      attempts: (own?.max_attempts ?? most('max_attempts') ?? quiz.max_attempts) || null,
      passwords: own?.password ? [own.password] : passwords.length > 0 ? passwords : quiz.password ? [quiz.password] : [],
    }
  }
}
