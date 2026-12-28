import { z } from 'zod'
import { answers, isAsked, itemForm, templateForm } from '../../../shared/feedback.ts'
import { type Activity, findActivity } from '../../core/activities.ts'
import { inTransaction, type PersonContext } from '../../core/context.ts'
import { found, missing, refuse } from '../../core/errors.ts'
import * as groups from '../../core/groups.ts'
import { person, router } from '../../core/trpc.ts'
import { findCourse } from '../../rights/facts.ts'
import { allow, canMark, course as courseRights, isYes, managesSite, activity as rights } from '../../rights/index.ts'
import { analysisOf } from './analysis.ts'
import * as questions from './questions.ts'
import { type Survey, surveyOf } from './questions.ts'
import * as responses from './responses.ts'
import * as templates from './templates.ts'

// The screens send 0 for an address that holds no number, which is then a 404.
const id = z.number().int().min(0)
const inSurvey = z.object({ activityId: id })
const oneItem = inSurvey.extend({ itemId: id })
const oneTemplate = inSurvey.extend({ id })
const oneResponse = inSurvey.extend({ number: id })
const onePage = inSurvey.extend({ page: z.number().int().min(1).max(100_000).default(1) })

// ---- Who may do it. Every procedure goes through one of these.

/** 404 for any other kind of activity. */
async function reader(ctx: PersonContext, activityId: number): Promise<Activity> {
  const activity = await findActivity(ctx, activityId)
  if (activity.type !== 'feedback') missing()
  allow(await rights.view(ctx, activity))
  return activity
}

const courseOf = async (ctx: PersonContext, { course_id }: Activity) => found(await findCourse(ctx, course_id))
const isStaff = async (ctx: PersonContext, activity: Activity): Promise<boolean> => canMark(ctx, await courseOf(ctx, activity))

/** Reads what people answered. */
export async function staff(ctx: PersonContext, activityId: number): Promise<Survey> {
  const activity = await reader(ctx, activityId)
  allow(await courseRights.viewReports(ctx, await courseOf(ctx, activity)))
  return surveyOf(ctx, activity)
}

async function editor(ctx: PersonContext, activityId: number): Promise<Activity> {
  const activity = await reader(ctx, activityId)
  allow(await rights.update(ctx, activity))
  return activity
}

/** A change by a teacher: all or nothing, while nobody answers or changes it too. */
const change = <Result>(ctx: PersonContext, activityId: number, work: (ctx: PersonContext, survey: Survey) => Promise<Result>): Promise<Result> =>
  inTransaction(ctx, async (ctx) => work(ctx, await surveyOf(ctx, await editor(ctx, activityId), 'change')))

/** Once, unless the teacher lets people answer more often. */
const mayAnswer = async (ctx: PersonContext, { activity, settings }: Survey, answered: boolean): Promise<boolean> =>
  (!answered || settings.allows_many) && isYes(await rights.participate(ctx, activity))

export const feedbackRouter = router({
  /** What stands on the page of the activity. */
  home: person.input(inSurvey).query(async ({ ctx, input }) => {
    const activity = await reader(ctx, input.activityId)
    const survey = await surveyOf(ctx, activity)
    const [isMarker, answered, items] = await Promise.all([isStaff(ctx, activity), responses.hasAnswered(ctx, activity), questions.itemsOf(ctx, activity.id)])
    const asked = items.filter(({ type }) => isAsked(type)).length
    return {
      staff: isMarker && { responses: await responses.countOf(ctx, await responses.readable(ctx, survey, true)), closed: await responses.isClosed(ctx, survey) },
      mayEdit: isYes(await rights.update(ctx, activity)),
      questions: asked,
      anonymous: survey.settings.is_anonymous,
      answered,
      mayAnswer: asked > 0 && (await mayAnswer(ctx, survey, answered)),
      maySeeResults: !isMarker && answered && survey.settings.shows_analysis,
    }
  }),

  // ---- Answering

  /** Staff go through it as a preview. */
  form: person.input(inSurvey).query(async ({ ctx, input }) => {
    const activity = await reader(ctx, input.activityId)
    const survey = await surveyOf(ctx, activity)
    const preview = await isStaff(ctx, activity)
    const may = preview || (await mayAnswer(ctx, survey, await responses.hasAnswered(ctx, activity)))
    return {
      preview,
      mayAnswer: may,
      anonymous: survey.settings.is_anonymous,
      numbered: survey.settings.numbers_questions,
      items: may ? await questions.shownItems(ctx, survey) : [],
    }
  }),

  send: person.input(inSurvey.extend({ anonymous: z.boolean(), answers })).mutation(async ({ ctx, input: { activityId, ...input } }) => {
    const activity = await reader(ctx, activityId)
    allow(await rights.participate(ctx, activity))
    return responses.send(ctx, activity, input)
  }),

  // ---- The questions

  questions: person.input(inSurvey).query(async ({ ctx, input }) => {
    const survey = await surveyOf(ctx, await editor(ctx, input.activityId))
    const [items, picked, answered] = await Promise.all([questions.shownItems(ctx, survey), questions.pickedIn(ctx, input.activityId), responses.isAnswered(ctx, input.activityId)])
    return { answered, numbered: survey.settings.numbers_questions, items: items.map((item) => ({ ...item, picked: picked.get(item.id) ?? [] })) }
  }),

  /** itemId: null for a new one, which goes to the end. */
  saveItem: person
    .input(inSurvey.extend({ itemId: id.nullable(), item: itemForm }))
    .mutation(({ ctx, input }) => change(ctx, input.activityId, (ctx) => questions.saveItem(ctx, input.activityId, input.itemId, input.item))),

  addPageBreak: person.input(inSurvey).mutation(({ ctx, input }) => change(ctx, input.activityId, (ctx) => questions.addPageBreak(ctx, input.activityId))),

  moveItem: person
    .input(oneItem.extend({ by: z.union([z.literal(-1), z.literal(1)]) }))
    .mutation(({ ctx, input }) => change(ctx, input.activityId, (ctx) => questions.moveItem(ctx, input.activityId, input.itemId, input.by))),

  deleteItem: person.input(oneItem).mutation(({ ctx, input }) => change(ctx, input.activityId, (ctx) => questions.deleteItems(ctx, input.activityId, input.itemId))),

  // ---- Templates

  templates: person.input(inSurvey).query(async ({ ctx, input }) => {
    const activity = await editor(ctx, input.activityId)
    const [answered, list] = await Promise.all([responses.isAnswered(ctx, activity.id), templates.list(ctx, activity)])
    return { answered, mayShare: managesSite(ctx.user), templates: list }
  }),

  saveTemplate: person.input(inSurvey.extend(templateForm.shape)).mutation(async ({ ctx, input }) => templates.save(ctx, await editor(ctx, input.activityId), input)),

  useTemplate: person
    .input(oneTemplate.extend({ replace: z.boolean() }))
    .mutation(({ ctx, input }) => change(ctx, input.activityId, (ctx, { activity }) => templates.use(ctx, activity, input.id, input.replace))),

  deleteTemplate: person.input(oneTemplate).mutation(async ({ ctx, input }) => templates.remove(ctx, await editor(ctx, input.activityId), input.id)),

  // ---- What people answered

  /** Students see it after they answered, if the teacher allows it: everybody together, without groups. */
  analysis: person.input(inSurvey.extend({ group: id.nullable().default(null) })).query(async ({ ctx, input }) => {
    const activity = await reader(ctx, input.activityId)
    const survey = await surveyOf(ctx, activity)
    const isMarker = await isStaff(ctx, activity)
    if (!isMarker && !(survey.settings.shows_analysis && (await responses.hasAnswered(ctx, activity)))) refuse()
    // Nobody can tell which group an anonymous answer came from.
    const byGroup = isMarker && !survey.settings.is_anonymous
    const where = await responses.readable(ctx, survey, isMarker, byGroup ? input.group : null)
    const [count, questions, choices] = await Promise.all([responses.countOf(ctx, where), analysisOf(ctx, activity.id, where), byGroup ? groups.choices(ctx, activity) : []])
    return {
      staff: isMarker,
      closed: isMarker && (await responses.isClosed(ctx, survey)),
      numbered: survey.settings.numbers_questions,
      groups: choices.map(({ id, name }) => ({ id, name })),
      count,
      questions,
    }
  }),

  responses: person.input(onePage).query(async ({ ctx, input }) => {
    const survey = await staff(ctx, input.activityId)
    return {
      anonymous: survey.settings.is_anonymous,
      closed: await responses.isClosed(ctx, survey),
      perPage: responses.perPage,
      ...(await responses.list(ctx, survey, await responses.readable(ctx, survey, true), input.page)),
    }
  }),

  /** The students who have not answered yet. */
  waiting: person.input(onePage).query(async ({ ctx, input }) => ({
    perPage: responses.perPage,
    ...(await responses.waiting(ctx, await staff(ctx, input.activityId), input.page)),
  })),

  response: person.input(oneResponse).query(async ({ ctx, input }) => {
    const survey = await staff(ctx, input.activityId)
    return {
      ...(await responses.show(ctx, survey, await responses.readable(ctx, survey, true), input.number)),
      mayDelete: isYes(await rights.update(ctx, survey.activity)),
    }
  }),

  deleteResponse: person
    .input(oneResponse)
    .mutation(({ ctx, input }) => change(ctx, input.activityId, async (ctx, survey) => responses.remove(ctx, survey, await responses.readable(ctx, survey, true), input.number))),
})
