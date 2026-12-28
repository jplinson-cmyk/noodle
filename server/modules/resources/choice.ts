import { sql } from 'kysely'
import { completionLabel } from '../../../shared/course.ts'
import { type ChoiceSettings, choiceSettings, emptyOption, mostOptions } from '../../../shared/resources.ts'
import { type Activity, defineActivityType } from '../../core/activities.ts'
import type { Context, PersonContext } from '../../core/context.ts'
import { fieldErrors } from '../../core/errors.ts'
import { choices, groupMode, inOrder } from '../../core/groups.ts'
import { oneOf } from '../../core/standing.ts'
import { canMark, canTeach, hasEnded, isYes, learnsIn, activity as rights } from '../../rights/index.ts'
import { answersIn, closedTo, optionsOf, picksOf, settingsOf, withoutAnswer } from './answers.ts'
import { courseOf, keep } from './common.ts'

const defaults: ChoiceSettings = {
  options: Array(5).fill(emptyOption),
  layout: 'vertical',
  allow_update: false,
  multiple: false,
  limit_answers: false,
  publish: 'never',
  show_names: false,
  show_unanswered: false,
  include_inactive: false,
}

export const choiceType = defineActivityType<ChoiceSettings>({
  key: 'choice',
  label: 'Choice',
  description: 'One question with a list of answers to pick from, such as a vote or a sign-up.',
  icon: 'hand-raised',
  category: 'communication',
  completionRules: ['none', 'manual', 'viewed', 'submitted'],
  completionLabel: (rule) => (rule === 'submitted' ? 'Make a choice' : completionLabel(rule)),
  defaults,
  settings: choiceSettings,
  /** With two empty rows to write in. */
  load: async (ctx, { id }) => ({ ...(await settingsOf(ctx, id)), options: [...(await optionsOf(ctx, id)), emptyOption, emptyOption].slice(0, mostOptions) }),
  async save(ctx, { id }, { options, ...settings }) {
    // Also holds back everybody who answers at this moment.
    await keep(ctx, 'choices', id, settings)
    const rows = options.filter((option) => option.text !== '')
    const old = await optionsOf(ctx, id)
    const gone = old.filter((option) => !rows.some((row) => row.id === option.id))
    await refuseChosen(ctx, gone)
    await ctx.db
      .deleteFrom('choice_options')
      .where('id', '=', oneOf(gone.map((option) => option.id)))
      .execute()
    for (const [position, { id: optionId, text, max_answers }] of rows.entries()) {
      const row = { text, max_answers: max_answers ?? 0, position, updated_at: new Date() }
      // The id of an option elsewhere, as in a copied activity, only adds an option here.
      if (old.some((option) => option.id === optionId)) await ctx.db.updateTable('choice_options').set(row).where('id', '=', optionId).execute()
      else
        await ctx.db
          .insertInto('choice_options')
          .values({ ...row, activity_id: id, created_at: row.updated_at })
          .execute()
    }
  },
  submitters: async (ctx, { id }) =>
    (await ctx.db.selectFrom('choice_answers').select('user_id').distinct().where('activity_id', '=', id).execute()).map((answer) => answer.user_id),
  reset: async (ctx, { id }) => void (await ctx.db.deleteFrom('choice_answers').where('activity_id', '=', id).execute()),
  staffLinks: ({ id }) => [{ label: 'Responses', url: `/activities/${id}/choice-responses` }],
})

/** An option that somebody picked cannot go. */
async function refuseChosen(ctx: Context, options: { id: number; text: string }[]): Promise<void> {
  const chosen = await ctx.db
    .selectFrom('choice_answers')
    .select(['choice_option_id', sql<number>`count(*)`.as('count')])
    .where('choice_option_id', '=', oneOf(options.map((option) => option.id)))
    .groupBy('choice_option_id')
    .execute()
  for (const { id, text } of options) {
    const count = chosen.find((one) => one.choice_option_id === id)?.count
    if (count === 1) fieldErrors({ 'settings.options': `One person chose "${text}", so it cannot be removed. Delete that response first.` })
    if (count) fieldErrors({ 'settings.options': `${count} people chose "${text}", so it cannot be removed. Delete those responses first.` })
  }
}

/** The options, what this person picked, and the results as far as they may see them. */
export async function readChoice(ctx: PersonContext, activity: Activity) {
  const course = await courseOf(ctx, activity)
  const [settings, options, picked] = [await settingsOf(ctx, activity.id), await optionsOf(ctx, activity.id), await picksOf(ctx, activity.id, ctx.user.id)]
  const [closed, staff, learner] = [await closedTo(ctx, activity, ctx.user.id, picked), await canMark(ctx, course), await learnsIn(ctx, course)]
  const answered = picked.length > 0
  const { publish, layout, multiple, allow_update, show_names } = settings
  const isOver = hasEnded(course) || (activity.closes_at !== null && activity.closes_at <= new Date())
  const isPublished = publish === 'always' || (publish === 'answered' && answered) || (publish === 'closed' && isOver)
  const answers = staff || isPublished ? await answersIn(ctx, activity) : []
  const people = new Set(answers.map((answer) => answer.user_id)).size
  const waiting = isPublished && settings.show_unanswered ? await withoutAnswer(ctx, activity) : null

  return {
    layout,
    multiple,
    options: options.map(({ id, text }) => ({ id, text, isFull: closed.has(id) })),
    picked,
    canAnswer: isYes(await rights.participate(ctx, activity)) && (!answered || allow_update),
    learner,
    /** How many people answered, for staff. */
    responses: staff ? people : null,
    results: isPublished
      ? {
          people,
          rows: options.map(({ id, text }) => {
            const own = answers.filter((answer) => answer.choice_option_id === id)
            return {
              id,
              text,
              count: own.length,
              percent: people ? Math.round((100 * own.length) / people) : 0,
              names: show_names ? inOrder(own).map((answer) => answer.name) : null,
            }
          }),
          waiting: waiting && { count: waiting.length, names: show_names ? waiting : null },
        }
      : null,
    /** Students read that the results come later. */
    waitsForClose: learner && publish === 'closed' && !isPublished,
  }
}

/** Who picked what, for staff, who always see names. */
export async function readResponses(ctx: PersonContext, activity: Activity, group: number | null) {
  const course = await courseOf(ctx, activity)
  const [options, groups, mode] = [await optionsOf(ctx, activity.id), await choices(ctx, activity), groupMode(activity, course)]
  // A group that was deleted or that this person has left is no choice any more.
  const chosen = groups.some((one) => one.id === group) ? group : null
  const answers = inOrder(await answersIn(ctx, activity, chosen))
  // With groups a limit counts for each group, so it says nothing about everyone together.
  const limited = (await settingsOf(ctx, activity.id)).limit_answers && (chosen !== null || mode === 'none')
  return {
    options: options.map(({ id, text, max_answers }) => ({
      id,
      text,
      most: limited && max_answers > 0 ? max_answers : null,
      answers: answers.filter((answer) => answer.choice_option_id === id).map(({ id, name }) => ({ id, name })),
    })),
    people: new Set(answers.map((answer) => answer.user_id)).size,
    waiting: await withoutAnswer(ctx, activity, chosen),
    groups: { mode, chosen, options: groups.map(({ id, name }) => ({ id, name })), everyone: mode === 'visible' || (await canTeach(ctx, course)) },
    canChange: isYes(await rights.update(ctx, activity)),
  }
}

/** What somebody picked, for the copy of their own data. */
export async function ownChoices(ctx: Context, userId: number) {
  const rows = await ctx.db
    .selectFrom('choice_answers')
    .innerJoin('activities', 'activities.id', 'choice_answers.activity_id')
    .innerJoin('choice_options', 'choice_options.id', 'choice_answers.choice_option_id')
    .select(['activities.title', 'activities.deleted_at', 'choice_options.text', 'choice_answers.created_at'])
    .where('choice_answers.user_id', '=', userId)
    .orderBy('choice_answers.id')
    .execute()
  return rows.map(({ title, deleted_at, text, created_at }) => ({ choice: deleted_at ? null : title, answer: text, answered_at: created_at }))
}
