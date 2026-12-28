import { z } from 'zod'
import { badgeForm, completionFilters, logFilters, newBadgeForm, participationFilters } from '../../../shared/reports.ts'
import type { PersonContext } from '../../core/context.ts'
import { person, router } from '../../core/trpc.ts'
import { allow, badge as badgeRights, course as rights } from '../../rights/index.ts'
import { openCourse } from '../people/course.ts'
import * as activities from './activities.ts'
import * as badges from './badges.ts'
import * as log from './log.ts'

// The screens send 0 for an address that holds no number, which is then a 404.
const id = z.number().int().min(0)
const inCourse = z.object({ courseId: id })
const page = z.number().int().min(1).max(1_000_000).default(1).catch(1)
/** Null: the badges of the whole site. */
const inPlace = z.object({ courseId: id.nullable() })
const onBadge = z.object({ id })

/** The course, or null for the site, when this person may make badges there. */
async function placeOf(ctx: PersonContext, courseId: number | null) {
  if (courseId !== null) return openCourse(ctx, courseId, badgeRights.create)
  allow(await badgeRights.create(ctx))
  return null
}

export const reportsRouter = router({
  /* Reports about a course */
  frame: person.input(inCourse).query(async ({ ctx, input }) => activities.readFrame(ctx, await openCourse(ctx, input.courseId, rights.viewReports))),
  logs: person
    .input(inCourse.extend({ ...logFilters.shape, page }))
    .query(async ({ ctx, input: { courseId, page, ...filters } }) => log.readLog(ctx, await openCourse(ctx, courseId, rights.viewLogs), filters, page)),
  liveLogs: person.input(inCourse).query(async ({ ctx, input }) => log.readLive(ctx, await openCourse(ctx, input.courseId, rights.viewLogs))),
  views: person
    .input(inCourse.extend({ group: id.default(0) }))
    .query(async ({ ctx, input }) => activities.readViews(ctx, await openCourse(ctx, input.courseId, rights.viewReports), input.group)),
  participation: person
    .input(inCourse.extend({ ...participationFilters.shape, page }))
    .query(async ({ ctx, input: { courseId, page, ...filters } }) => activities.readParticipation(ctx, await openCourse(ctx, courseId, rights.viewReports), filters, page)),
  idle: person
    .input(inCourse.extend(participationFilters.shape))
    .query(async ({ ctx, input: { courseId, ...filters } }) => activities.readIdle(ctx, await openCourse(ctx, courseId, rights.viewReports), filters)),
  completion: person
    .input(inCourse.extend({ ...completionFilters.shape, page }))
    .query(async ({ ctx, input: { courseId, page, ...filters } }) => activities.readCompletion(ctx, await openCourse(ctx, courseId, rights.viewReports), filters, page)),
  setCompletion: person
    .input(inCourse.extend({ activityId: id, userId: id, done: z.boolean() }))
    .mutation(async ({ ctx, input }) => activities.setCompletion(ctx, await openCourse(ctx, input.courseId, rights.viewReports), input)),

  /* The badges of one person */
  myBadges: person.input(z.object({ search: z.string().max(200).default(''), page })).query(({ ctx, input }) => badges.readMine(ctx, input.search.trim(), input.page)),
  showBadge: person.input(onBadge.extend({ isPublic: z.boolean() })).mutation(({ ctx, input }) => badges.showMine(ctx, input.id, input.isPublic)),
  award: person.input(z.object({ hash: z.string().max(100) })).query(({ ctx, input }) => badges.readAward(ctx, input.hash)),

  /* The badges of a course or of the site. Those with a badge ask for the right to that badge. */
  badges: person
    .input(inPlace)
    .query(async ({ ctx, input }) => badges.readList(ctx, input.courseId === null ? await placeOf(ctx, null) : await openCourse(ctx, input.courseId, rights.view))),
  newBadge: person.input(inPlace).query(async ({ ctx, input }) => badges.readNew(ctx, await placeOf(ctx, input.courseId))),
  createBadge: person.input(inPlace.extend({ form: newBadgeForm })).mutation(async ({ ctx, input }) => badges.createBadge(ctx, await placeOf(ctx, input.courseId), input.form)),
  badge: person.input(onBadge).query(({ ctx, input }) => badges.readBadge(ctx, input.id)),
  saveBadge: person.input(onBadge.extend({ form: badgeForm })).mutation(({ ctx, input }) => badges.saveBadge(ctx, input.id, input.form)),
  switchBadge: person.input(onBadge.extend({ on: z.boolean() })).mutation(({ ctx, input }) => badges.switchBadge(ctx, input.id, input.on)),
  deleteBadge: person.input(onBadge).mutation(({ ctx, input }) => badges.deleteBadge(ctx, input.id)),
  recipients: person.input(onBadge.extend({ page })).query(({ ctx, input }) => badges.readRecipients(ctx, input.id, input.page)),
  candidates: person.input(onBadge.extend({ search: z.string().trim().min(2).max(200) })).query(({ ctx, input }) => badges.findCandidates(ctx, input.id, input.search)),
  giveBadge: person.input(onBadge.extend({ userId: id })).mutation(({ ctx, input }) => badges.give(ctx, input.id, input.userId)),
  takeBackBadge: person.input(onBadge.extend({ awardId: id })).mutation(({ ctx, input }) => badges.takeBack(ctx, input.id, input.awardId)),
})
