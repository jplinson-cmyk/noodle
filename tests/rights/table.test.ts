import { expect, test } from 'vitest'
import type { Context } from '../../server/core/context.ts'
import { encrypt } from '../../server/core/secret.ts'
import type { Answer } from '../../server/rights/index.ts'
import * as rights from '../../server/rights/index.ts'
import { quizReview, type Row } from '../kit/index.ts'
import { inDays, letters, makeWorld, minutesAgo, type World } from './world.ts'

type Ask = (ctx: Context, user: Row<'users'>) => Promise<Answer>
/** Makes the things once, then everybody asks. Letters: see world.ts; "somebody else" counts for the teacher elsewhere, too. */
type Line = [name: string, make: (world: World) => Ask | Promise<Ask>, expected: string]

const { course, activity, submission, quizAttempt, gradeItem, grade, discussion, post, glossaryEntry, record, wikiPage, workshopSubmission } = rights
const key = 'KEY12345'
const joinable = () => ({ self_enrolment: true, enrolment_key: encrypt(key) })
const deleted = (w: World) => w.courseWith({ ...joinable(), deleted_at: new Date() })
const unpublished = { is_published: false }
const scoreOnly = () => ({ ...quizReview, open: { marks: true }, closed: { attempt: true } })
const anHourAgo = () => minutesAgo(60)

/** One question about the course of the world, changed or not. */
const ofCourse =
  (ask: (ctx: Context, course: Row<'courses'>) => Promise<Answer>, change?: (w: World) => Promise<Row<'courses'>>): Line[1] =>
  async (w) => {
    const row = change ? await change(w) : w.course
    return (ctx) => ask(ctx, row)
  }
/** One question about a thing that is made for it. */
const of =
  <Thing>(ask: (ctx: Context, thing: Thing) => Promise<Answer>, make: (w: World) => Promise<Thing>): Line[1] =>
  async (w) => {
    const thing = await make(w)
    return (ctx) => ask(ctx, thing)
  }

const someone = (ask: (ctx: Context, person: Row<'users'>) => Promise<Answer>) => of(ask, (w) => w.make.user())
const self =
  (ask: (ctx: Context, person: Row<'users'>) => Promise<Answer>): Line[1] =>
  () =>
  (ctx, user) =>
    ask(ctx, user)

const people: Line[] = [
  ['user.viewAny', () => rights.user.viewAny, 'YYffff'],
  ['user.create a member', () => (ctx) => rights.user.create(ctx, 'member'), 'YYffff'],
  ['user.create a manager', () => (ctx) => rights.user.create(ctx, 'manager'), 'Yfffff'],
  ['user.create an administrator', () => (ctx) => rights.user.create(ctx, 'admin'), 'Yfffff'],
  ['user.view somebody', someone(rights.user.view), 'YYffff'],
  ['user.view self', self(rights.user.view), 'YYYYYY'],
  ['user.viewProfile of a student', of(rights.user.viewProfile, async (w) => w.student), 'YYYYYn'],
  ['user.viewProfile of self', self(rights.user.viewProfile), 'YYYYYY'],
  ['user.update somebody', someone(rights.user.update), 'Yfffff'],
  ['user.update self', self(rights.user.update), 'YYYYYY'],
  ['user.changeRole of somebody', someone(rights.user.changeRole), 'Yfffff'],
  ['user.changeRole of self', self(rights.user.changeRole), 'ffffff'],
  ['user.suspend somebody', someone(rights.user.suspend), 'Yfffff'],
  ['user.suspend self', self(rights.user.suspend), 'ffffff'],
  ['user.erase somebody', someone(rights.user.erase), 'Yfffff'],
  ['user.erase self', self(rights.user.erase), 'ffffff'],
  ['user.resetSignIn of somebody', someone(rights.user.resetSignIn), 'Yfffff'],
  ['user.resetSignIn of self', self(rights.user.resetSignIn), 'ffffff'],
  ['category.create', () => rights.category.create, 'YYffff'],
  ['category.update', () => rights.category.update, 'YYffff'],
  ['category.delete', () => rights.category.delete, 'YYffff'],
  ['cohort.viewAny', () => rights.cohort.viewAny, 'YYffff'],
  ['cohort.create', () => rights.cohort.create, 'YYffff'],
  ['cohort.update', () => rights.cohort.update, 'YYffff'],
  ['cohort.delete', () => rights.cohort.delete, 'YYffff'],
  ['site.manageSettings', () => rights.site.manageSettings, 'Yfffff'],
  ['site.viewAuditLog', () => rights.site.viewAuditLog, 'Yfffff'],

  // Messages are private to their members, so no role gives anything.
  ['conversation.view between other people', of(rights.conversation.view, async (w) => w.talk(await w.make.user(), await w.make.user())), 'nnnnnn'],
  ['conversation.view own', (w) => async (ctx, user) => rights.conversation.view(ctx, await w.talk(user, await w.make.user())), 'YYYYYY'],
  ['conversation.send between other people', of(rights.conversation.send, async (w) => w.talk(await w.make.user(), await w.make.user())), 'nnnnnn'],
  ['conversation.send to a stranger', (w) => async (ctx, user) => rights.conversation.send(ctx, await w.talk(user, await w.make.user())), 'YYffff'],

  ['calendarEvent.create an own event', () => (ctx) => rights.calendarEvent.create(ctx, 'user'), 'YYYYYY'],
  ['calendarEvent.create a course event', (w) => (ctx) => rights.calendarEvent.create(ctx, 'course', w.course), 'YYYYfn'],
  [
    'calendarEvent.create a group event',
    async (w) => {
      const group = await w.make.group({ course_id: w.course.id })
      return (ctx) => rights.calendarEvent.create(ctx, 'group', w.course, group)
    },
    'YYYYfn',
  ],
  [
    'calendarEvent.create for a group of another course',
    async (w) => {
      const group = await w.make.group()
      return (ctx) => rights.calendarEvent.create(ctx, 'group', w.course, group)
    },
    'fffffn',
  ],
  ['calendarEvent.create a site event', () => (ctx) => rights.calendarEvent.create(ctx, 'site'), 'YYffff'],
  ['calendarEvent.update an own event', of(rights.calendarEvent.update, (w) => w.make.calendarEvent({ user_id: w.student.id })), 'nnnnYn'],
  [
    'calendarEvent.delete a course event',
    of(rights.calendarEvent.delete, (w) => w.make.calendarEvent({ type: 'course', user_id: w.people.teacher.id, course_id: w.course.id })),
    'YYYYfn',
  ],

  ['badge.view', of(rights.badge.view, (w) => w.make.badge({ course_id: w.course.id })), 'YYYYYY'],
  ['badge.view a draft', of(rights.badge.view, (w) => w.make.badge({ course_id: w.course.id, status: 'draft' })), 'YYYnnn'],
  ['badge.create in a course', ofCourse(rights.badge.create), 'YYYnnn'],
  ['badge.create for the site', () => (ctx) => rights.badge.create(ctx), 'YYnnnn'],
  ['badge.manage', of(rights.badge.manage, (w) => w.make.badge({ course_id: w.course.id })), 'YYYnnn'],

  ['backup.viewAny', () => rights.backup.viewAny, 'YYffff'],
  ['backup.view content only', of(rights.backup.view, (w) => w.make.backup({ course_id: w.course.id, options: { people: false } })), 'YYYnnn'],
  ['backup.view with people', of(rights.backup.view, (w) => w.make.backup({ course_id: w.course.id, options: { people: true } })), 'YYnnnn'],
  ['backup.delete with people', of(rights.backup.delete, (w) => w.make.backup({ course_id: w.course.id, options: { people: true } })), 'YYnnnn'],
]

const courses: Line[] = [
  ['course.create', () => course.create, 'YYffff'],
  ['course.delete', ofCourse(course.delete), 'YYfffn'],
  ['course.restore', ofCourse(course.restore), 'YYnnnn'],
  ['course.restore deleted', ofCourse(course.restore, deleted), 'YYnnnn'],
  ['course.seeInCatalogue', ofCourse(course.seeInCatalogue), 'YYYYYn'],
  ['course.seeInCatalogue deleted', ofCourse(course.seeInCatalogue, deleted), 'nnnnnn'],
  ['course.seeInCatalogue when joinable', ofCourse(course.seeInCatalogue, (w) => w.courseWith(joinable())), 'YYYYYY'],
  ['course.seeInCatalogue unpublished', ofCourse(course.seeInCatalogue, (w) => w.courseWith({ ...joinable(), ...unpublished })), 'YYYYnn'],
  ['course.view', ofCourse(course.view), 'YYYYYn'],
  ['course.view deleted', ofCourse(course.view, deleted), 'nnnnnn'],
  ['course.view when joinable', ofCourse(course.view, (w) => w.courseWith(joinable())), 'YYYYYf'],
  ['course.view unpublished', ofCourse(course.view, (w) => w.courseWith(unpublished)), 'YYYYnn'],
  ['course.view not started', ofCourse(course.view, (w) => w.courseWith({ starts_at: inDays(1) })), 'YYYYfn'],
  ['course.view ended', ofCourse(course.view, (w) => w.courseWith({ ends_at: inDays(-1) })), 'YYYYYn'],
  ['course.update', ofCourse(course.update), 'YYYffn'],
  ['course.update deleted', ofCourse(course.update, deleted), 'nnnnnn'],
  ['course.update unpublished', ofCourse(course.update, (w) => w.courseWith(unpublished)), 'YYYfnn'],
  [
    'course.selfEnrol with the key',
    ofCourse(
      (ctx, row) => course.selfEnrol(ctx, row, key),
      (w) => w.courseWith(joinable()),
    ),
    'YYfffY',
  ],
  [
    'course.selfEnrol with a wrong key',
    ofCourse(
      (ctx, row) => course.selfEnrol(ctx, row, 'KEY12346'),
      (w) => w.courseWith(joinable()),
    ),
    'ffffff',
  ],
  [
    'course.selfEnrol without the key',
    ofCourse(
      (ctx, row) => course.selfEnrol(ctx, row),
      (w) => w.courseWith(joinable()),
    ),
    'ffffff',
  ],
  [
    'course.selfEnrol switched off',
    ofCourse(
      (ctx, row) => course.selfEnrol(ctx, row, key),
      (w) => w.courseWith({ ...joinable(), self_enrolment: false }),
    ),
    'nnnnnn',
  ],
  [
    'course.selfEnrol unpublished',
    ofCourse(
      (ctx, row) => course.selfEnrol(ctx, row, key),
      (w) => w.courseWith({ ...joinable(), ...unpublished }),
    ),
    'nnnnnn',
  ],
  ['course.viewParticipants', ofCourse(course.viewParticipants), 'YYYYfn'],
  ['course.seeParticipants', ofCourse(course.seeParticipants), 'YYYYYn'],
  ['course.viewGroups', ofCourse(course.viewGroups), 'YYYYfn'],
  ['course.manageGroups', ofCourse(course.manageGroups), 'YYYffn'],
  ['course.viewLogs', ofCourse(course.viewLogs), 'YYYffn'],
  ['course.switchRole', ofCourse(course.switchRole), 'YYYffn'],
  ['course.viewReports', ofCourse(course.viewReports), 'YYYYfn'],
  ['course.viewGradebook', ofCourse(course.viewGradebook), 'YYYYfn'],
  ['course.viewGradebook deleted', ofCourse(course.viewGradebook, deleted), 'nnnnnn'],
  ['course.viewOwnGrades', ofCourse(course.viewOwnGrades), 'ffffYn'],
  ['course.viewOwnGrades unpublished', ofCourse(course.viewOwnGrades, (w) => w.courseWith(unpublished)), 'ffffnn'],
  ['course.copy', ofCourse(course.copy), 'YYfffn'],
  ['course.viewOwnGradebook', ofCourse(course.viewOwnGradebook), 'ffffYn'],
  ['course.viewOwnGradebook switched off', ofCourse(course.viewOwnGradebook, (w) => w.courseWith({ show_grades: false })), 'fffffn'],
  ['course.viewOwnCompletion', ofCourse(course.viewOwnCompletion, (w) => w.courseWith({ completion_criteria: '{"match":"all"}' })), 'ffffYn'],
  ['course.viewOwnCompletion without conditions', ofCourse(course.viewOwnCompletion), 'fffffn'],
  ['course.completeSelf', ofCourse(course.completeSelf, (w) => w.courseWith({ completion_criteria: '{"match":"all","self":true}' })), 'ffffYn'],
  ['course.completeSelf when nobody asks', ofCourse(course.completeSelf, (w) => w.courseWith({ completion_criteria: '{"match":"all"}' })), 'fffffn'],

  ['enrolment.create a student', ofCourse((ctx, row) => rights.enrolment.create(ctx, row, 'student')), 'YYYffn'],
  ['enrolment.create in a deleted course', ofCourse((ctx, row) => rights.enrolment.create(ctx, row, 'student'), deleted), 'nnnnnn'],
  ['enrolment.create an assistant', ofCourse((ctx, row) => rights.enrolment.create(ctx, row, 'assistant')), 'YYYffn'],
  ['enrolment.create a teacher', ofCourse((ctx, row) => rights.enrolment.create(ctx, row, 'teacher')), 'YYfffn'],
  [
    'enrolment.update student to assistant',
    of(
      (ctx, row: Row<'enrolments'>) => rights.enrolment.update(ctx, row, 'assistant'),
      (w) => w.enrolmentOf(w.student),
    ),
    'YYYffn',
  ],
  [
    'enrolment.update student to teacher',
    of(
      (ctx, row: Row<'enrolments'>) => rights.enrolment.update(ctx, row, 'teacher'),
      (w) => w.enrolmentOf(w.student),
    ),
    'YYfffn',
  ],
  [
    'enrolment.update teacher to student',
    of(
      (ctx, row: Row<'enrolments'>) => rights.enrolment.update(ctx, row, 'student'),
      (w) => w.enrolmentOf(w.people.teacher),
    ),
    'YYfffn',
  ],
  ['enrolment.end a student', of(rights.enrolment.end, (w) => w.enrolmentOf(w.student)), 'YYYffn'],
  ['enrolment.end a teacher', of(rights.enrolment.end, (w) => w.enrolmentOf(w.people.teacher)), 'YYfffn'],
  ['enrolment.changeMethod without teachers', of(rights.enrolment.changeMethod, (w) => w.make.enrolmentMethod({ course_id: w.course.id, type: 'self' })), 'YYYffn'],
  ['enrolment.changeMethod with teachers', of(rights.enrolment.changeMethod, (w) => w.make.enrolmentMethod({ course_id: w.course.id, type: 'manual' })), 'YYfffn'],

  ['gradeItem.create', ofCourse(gradeItem.create), 'YYYffn'],
  ['gradeItem.create in a deleted course', ofCourse(gradeItem.create, deleted), 'nnnnnn'],
  ['gradeItem.update', of(gradeItem.update, (w) => w.gradeItem()), 'YYYffn'],
  ['gradeItem.delete', of(gradeItem.delete, (w) => w.gradeItem()), 'YYYffn'],
  ['grade.view released', of(grade.view, (w) => w.grade()), 'YYYYYn'],
  ['grade.view not released', of(grade.view, (w) => w.grade({ is_visible: false })), 'YYYYnn'],
  [
    'grade.update',
    async (w) => {
      const item = await w.gradeItem()
      return (ctx) => grade.update(ctx, item, w.student.id)
    },
    'YYYYfn',
  ],
]

const hidden = { is_visible: false }
const closed = () => ({ closes_at: new Date() })
const early = () => ({ opens_at: inDays(1) })
const gone = () => ({ deleted_at: new Date() })

const activities: Line[] = [
  ['activity.view', of(activity.view, (w) => w.page()), 'YYYYYn'],
  ['activity.view closed', of(activity.view, (w) => w.page(closed())), 'YYYYYn'],
  ['activity.view not yet open', of(activity.view, (w) => w.page(early())), 'YYYYfn'],
  ['activity.view hidden', of(activity.view, (w) => w.page(hidden)), 'YYYYnn'],
  ['activity.view in a hidden section', of(activity.view, async (w) => w.page({ section_id: (await w.make.section({ course_id: w.course.id, is_visible: false })).id })), 'YYYYnn'],
  ['activity.view deleted', of(activity.view, (w) => w.page(gone())), 'nnnnnn'],
  [
    'activity.view in a deleted course',
    of(activity.view, async (w) => {
      const page = await w.page()
      await deleted(w)
      return page
    }),
    'nnnnnn',
  ],
  ['activity.create', ofCourse(activity.create), 'YYYffn'],
  ['activity.update', of(activity.update, (w) => w.page()), 'YYYffn'],
  ['activity.update deleted', of(activity.update, (w) => w.page(gone())), 'nnnnnn'],
  ['activity.update hidden', of(activity.update, (w) => w.page(hidden)), 'YYYfnn'],
  ['activity.delete', of(activity.delete, (w) => w.page()), 'YYYffn'],
  ['activity.restore', of(activity.restore, (w) => w.page(gone())), 'YYYnnn'],
  ['activity.participate', of(activity.participate, (w) => w.assignment()), 'ffffYn'],
  ['activity.participate closed', of(activity.participate, (w) => w.assignment(closed())), 'fffffn'],
  ['activity.participate not yet open', of(activity.participate, (w) => w.assignment(early())), 'fffffn'],
  ['activity.participate hidden', of(activity.participate, (w) => w.assignment(hidden)), 'ffffnn'],
  [
    'activity.participate after the course ended',
    of(activity.participate, async (w) => {
      await w.courseWith({ ends_at: inDays(-1) })
      return w.assignment()
    }),
    'fffffn',
  ],
  [
    'activity.participate closed, with an own extension',
    of(activity.participate, async (w) => {
      const assignment = await w.assignment({ closes_at: inDays(-1) })
      await w.make.submission({ activity_id: assignment.id, user_id: w.student.id, extended_until: inDays(1) })
      return assignment
    }),
    'ffffYn',
  ],
  ['activity.complete', of(activity.complete, (w) => w.page({ completion_rule: 'manual' })), 'ffffYn'],
  ['activity.complete under another rule', of(activity.complete, (w) => w.page({ completion_rule: 'viewed' })), 'fffffn'],
  ['activity.complete hidden', of(activity.complete, (w) => w.page({ completion_rule: 'manual', ...hidden })), 'ffffnn'],
  ['activity.attempt', of(activity.attempt, (w) => w.quiz()), 'ffffYn'],
  ['activity.attempt closed', of(activity.attempt, (w) => w.quiz(closed())), 'fffffn'],
  ['activity.attempt hidden', of(activity.attempt, (w) => w.quiz(hidden)), 'ffffnn'],
  ['activity.attempt something that is no quiz', of(activity.attempt, (w) => w.assignment()), 'fffffn'],

  ['submission.view own, for the student', of(submission.view, (w) => w.submission('submitted')), 'YYYYYn'],
  ['submission.view a draft', of(submission.view, (w) => w.submission()), 'nnnnYn'],
  ['submission.update a draft', of(submission.update, (w) => w.submission()), 'ffffYn'],
  ['submission.update submitted work', of(submission.update, (w) => w.submission('submitted')), 'fffffn'],
  ['submission.update marked work', of(submission.update, (w) => w.submission('marked')), 'fffffn'],
  ['submission.submit a draft', of(submission.submit, (w) => w.submission()), 'ffffYn'],
  ['submission.submit after closing', of(submission.submit, (w) => w.submission('draft', { activity: closed() })), 'fffffn'],
  ['submission.mark', of(submission.mark, (w) => w.submission('submitted')), 'YYYYfn'],
  ['submission.reopen', of(submission.reopen, (w) => w.submission('marked')), 'YYYYfn'],
  ['submission.extend', of(submission.extend, (w) => w.submission()), 'YYYYfn'],

  ['quizAttempt.view own, for the student', of(quizAttempt.view, (w) => w.attempt('in_progress')), 'YYYYYn'],
  ['quizAttempt.update', of(quizAttempt.update, (w) => w.attempt('in_progress')), 'ffffYn'],
  ['quizAttempt.update when time is up', of(quizAttempt.update, (w) => w.attempt('in_progress', { given: { expires_at: new Date() } })), 'fffffn'],
  ['quizAttempt.update finished', of(quizAttempt.update, (w) => w.attempt('graded')), 'fffffn'],
  ['quizAttempt.submit', of(quizAttempt.submit, (w) => w.attempt('in_progress', { given: { expires_at: inDays(1) } })), 'ffffYn'],
  ['quizAttempt.submit when time is up', of(quizAttempt.submit, (w) => w.attempt('in_progress', { given: { expires_at: new Date() } })), 'fffffn'],
  ['quizAttempt.review', of(quizAttempt.review, (w) => w.attempt('graded')), 'YYYYYn'],
  ['quizAttempt.review in progress', of(quizAttempt.review, (w) => w.attempt('in_progress')), 'YYYYfn'],
  ['quizAttempt.review, score only', of(quizAttempt.review, (w) => w.attempt('graded', { settings: { review: scoreOnly() }, given: { submitted_at: anHourAgo() } })), 'YYYYfn'],
  [
    'quizAttempt.review before closing',
    of(quizAttempt.review, (w) => w.attempt('graded', { settings: { review: scoreOnly() }, activity: { closes_at: inDays(1) }, given: { submitted_at: anHourAgo() } })),
    'YYYYfn',
  ],
  [
    'quizAttempt.review after closing',
    of(quizAttempt.review, (w) => w.attempt('graded', { settings: { review: scoreOnly() }, activity: closed(), given: { submitted_at: anHourAgo() } })),
    'YYYYYn',
  ],
  ['quizAttempt.review before release', of(quizAttempt.review, (w) => w.attempt('graded', { released: false })), 'YYYYfn'],
  ['quizAttempt.mark', of(quizAttempt.mark, (w) => w.attempt('submitted')), 'YYYYfn'],
]

/** Posts of whoever asks. */
const ownPost =
  (ask: (ctx: Context, row: Row<'posts'>) => Promise<Answer>, more?: () => Parameters<World['reply']>[1]): Line[1] =>
  (w) =>
  async (ctx, user) =>
    ask(ctx, await w.reply(user, more?.()))
const ofPost = (ask: (ctx: Context, row: Row<'posts'>) => Promise<Answer>, more?: () => Parameters<World['reply']>[1]) =>
  of(ask, async (w) => w.reply(await w.make.user(), more?.()))
/** By the teacher, so not the student's own. */
const byTeacher = (w: World) => ({ user_id: w.people.teacher.id })

const written: Line[] = [
  ['discussion.view', of(discussion.view, (w) => w.discussion()), 'YYYYYn'],
  ['discussion.view before its display dates', of(discussion.view, (w) => w.discussion({ display_from: inDays(1) })), 'YYYYnn'],
  ['discussion.create', of(discussion.create, (w) => w.forum()), 'YYYYYn'],
  ['discussion.create an announcement', of(discussion.create, (w) => w.forum({}, { students_can_start: false })), 'YYYYfn'],
  ['discussion.create in a closed forum', of(discussion.create, (w) => w.forum(closed())), 'YYYYfn'],
  ['discussion.reply', of(discussion.reply, (w) => w.discussion()), 'YYYYYn'],
  ['discussion.reply when locked', of(discussion.reply, (w) => w.discussion({ is_locked: true })), 'YYYYfn'],
  ['discussion.reply in a closed forum', of(discussion.reply, (w) => w.discussion({}, closed())), 'YYYYfn'],
  ['discussion.moderate', of(discussion.moderate, (w) => w.discussion()), 'YYYYfn'],

  ['post.view', ofPost(post.view), 'YYYYYn'],
  ['post.view a private reply to somebody else', of(post.view, async (w) => w.reply(await w.make.user(), { post: { private_to_user_id: (await w.make.user()).id } })), 'YYYYnn'],
  ['post.reply', ofPost(post.reply), 'YYYYYn'],
  ['post.rate', ofPost(post.rate, () => ({ settings: { rating_roles: 'staff' } })), 'YYYYfn'],
  ['post.rate when everyone may', ofPost(post.rate, () => ({ settings: { rating_roles: 'all' } })), 'YYYYYn'],
  ['post.rate own', ownPost(post.rate, () => ({ settings: { rating_roles: 'all' } })), 'fffffn'],
  ['post.update own', ownPost(post.update), 'YYYYYn'],
  ['post.update own, locked', ownPost(post.update, () => ({ discussion: { is_locked: true } })), 'YYYYfn'],
  ['post.update own, removed', ownPost(post.update, () => ({ post: gone() })), 'fffffn'],
  ['post.update of somebody else', ofPost(post.update), 'YYYYfn'],
  ['post.update own, after half an hour', ownPost(post.update, () => ({ post: { created_at: minutesAgo(31) } })), 'YYYYfn'],
  ['post.delete own', ownPost(post.delete), 'YYYYYn'],
  ['post.delete own, locked', ownPost(post.delete, () => ({ discussion: { is_locked: true } })), 'YYYYfn'],
  ['post.delete of somebody else', ofPost(post.delete), 'YYYYfn'],
  ['post.delete the own first post', (w) => async (ctx, user) => post.delete(ctx, await w.make.post({ discussion_id: (await w.discussion()).id, user_id: user.id })), 'fffffn'],

  ['glossaryEntry.view', of(glossaryEntry.view, (w) => w.glossaryEntry()), 'YYYYYn'],
  ['glossaryEntry.view waiting for approval', of(glossaryEntry.view, (w) => w.glossaryEntry({ is_approved: false, ...byTeacher(w) })), 'YYYYnn'],
  ['glossaryEntry.create', of(glossaryEntry.create, async (w) => w.activityOf(await w.glossaryEntry())), 'YYYYYn'],
  ['glossaryEntry.create in a closed glossary', of(glossaryEntry.create, async (w) => w.activityOf(await w.glossaryEntry({}, {}, closed()))), 'YYYYfn'],
  ['glossaryEntry.update own, for the student', of(glossaryEntry.update, (w) => w.glossaryEntry()), 'YYYYYn'],
  ['glossaryEntry.update of somebody else', of(glossaryEntry.update, (w) => w.glossaryEntry(byTeacher(w))), 'YYYYfn'],
  ['glossaryEntry.update own, after half an hour', of(glossaryEntry.update, (w) => w.glossaryEntry({ created_at: minutesAgo(31) }, { always_editable: false })), 'YYYYfn'],
  ['glossaryEntry.approve', of(glossaryEntry.approve, (w) => w.glossaryEntry({ is_approved: false })), 'YYYYfn'],
  ['glossaryEntry.comment', of(glossaryEntry.comment, (w) => w.glossaryEntry({}, { allows_comments: true })), 'YYYYYn'],
  ['glossaryEntry.comment switched off', of(glossaryEntry.comment, (w) => w.glossaryEntry({}, { allows_comments: false })), 'fffffn'],

  ['bookChapter.view', of(rights.bookChapter.view, async (w) => w.make.bookChapter({ activity_id: (await w.make.book({ course_id: w.course.id })).id })), 'YYYYYn'],
  [
    'bookChapter.view hidden',
    of(rights.bookChapter.view, async (w) => {
      const { id: activity_id } = await w.make.book({ course_id: w.course.id })
      await w.make.bookChapter({ activity_id })
      return w.make.bookChapter({ activity_id, is_hidden: true })
    }),
    'YYYYnn',
  ],
  ['bookChapter.update', of(rights.bookChapter.update, async (w) => w.make.bookChapter({ activity_id: (await w.make.book({ course_id: w.course.id })).id })), 'YYYffn'],

  ['record.view', of(record.view, (w) => w.record(w.people.teacher)), 'YYYYYn'],
  ['record.view waiting for approval', of(record.view, async (w) => w.record(await w.classmate(), { needs_approval: true })), 'YYYYnn'],
  ['record.create', of(record.create, (w) => w.database()), 'YYYYYn'],
  ['record.create in a closed database', of(record.create, (w) => w.database({}, closed())), 'YYYYfn'],
  ['record.update own, for the student', of(record.update, (w) => w.record(w.student)), 'YYYYYn'],
  ['record.update of somebody else', of(record.update, (w) => w.record(w.people.teacher)), 'YYYYfn'],
  ['record.delete own, for the student', of(record.delete, (w) => w.record(w.student)), 'YYYYYn'],
  ['record.comment', of(record.comment, (w) => w.record(w.student, { allows_comments: true })), 'YYYYYn'],
  ['record.comment switched off', of(record.comment, (w) => w.record(w.student)), 'fffffn'],
  [
    'record.deleteComment own, for the student',
    of(
      (ctx, row: { record: Row<'records'>; comment: Row<'record_comments'> }) => record.deleteComment(ctx, row.record, row.comment),
      async (w) => {
        const one = await w.record(w.student, { allows_comments: true })
        return { record: one, comment: await w.make.recordComment({ record_id: one.id, user_id: w.student.id }) }
      },
    ),
    'YYYYYn',
  ],
  [
    'record.deleteComment of somebody else',
    of(
      (ctx, row: { record: Row<'records'>; comment: Row<'record_comments'> }) => record.deleteComment(ctx, row.record, row.comment),
      async (w) => {
        const one = await w.record(w.student, { allows_comments: true })
        return { record: one, comment: await w.make.recordComment({ record_id: one.id, ...byTeacher(w) }) }
      },
    ),
    'YYYYfn',
  ],
  ['record.moderate', of(record.moderate, (w) => w.database()), 'YYYYfn'],
  ['record.contribute', of(record.contribute, (w) => w.database()), 'ffffYn'],
  ['record.contribute when read only', of(record.contribute, (w) => w.database({ read_only_from: inDays(-1) })), 'fffffn'],

  ['wikiPage.view', of(wikiPage.view, (w) => w.wikiPage()), 'YYYYYn'],
  ['wikiPage.view in the own wiki of a classmate', of(wikiPage.view, (w) => w.wikiPage({ mode: 'individual' })), 'YYYYnn'],
  [
    'wikiPage.create',
    of(
      (ctx, wiki: Row<'activities'>) => wikiPage.create(ctx, wiki, 'all'),
      async (w) => w.activityOf(await w.wikiPage()),
    ),
    'YYYYYn',
  ],
  ['wikiPage.update', of(wikiPage.update, (w) => w.wikiPage()), 'YYYYYn'],
  ['wikiPage.update in a closed wiki', of(wikiPage.update, (w) => w.wikiPage({}, closed())), 'YYYYfn'],
  ['wikiPage.moderate', of(wikiPage.moderate, (w) => w.wikiPage()), 'YYYYfn'],
  [
    'wikiPage.deleteComment own, for the student',
    async (w) => {
      const page = await w.wikiPage()
      return (ctx) => wikiPage.deleteComment(ctx, page, { user_id: w.student.id })
    },
    'YYYYYn',
  ],
  [
    'wikiPage.deleteComment of somebody else',
    async (w) => {
      const page = await w.wikiPage()
      return (ctx) => wikiPage.deleteComment(ctx, page, byTeacher(w))
    },
    'YYYYfn',
  ],

  ['workshopSubmission.view own, for the student', of(workshopSubmission.view, (w) => w.workshopWork('submission')), 'YYYYYn'],
  ['workshopSubmission.view of a classmate', of(workshopSubmission.view, async (w) => w.workshopWork('assessment', await w.classmate())), 'YYYYnn'],
  ['workshopSubmission.create', of(workshopSubmission.create, async (w) => w.activityOf(await w.workshopWork('submission', await w.classmate()))), 'ffffYn'],
  ['workshopSubmission.create while assessing', of(workshopSubmission.create, async (w) => w.activityOf(await w.workshopWork('assessment', await w.classmate()))), 'fffffn'],
  ['workshopSubmission.update own, for the student', of(workshopSubmission.update, (w) => w.workshopWork('submission')), 'ffffYn'],
  ['workshopSubmission.update own while assessing', of(workshopSubmission.update, (w) => w.workshopWork('assessment')), 'fffffn'],
  ['workshopSubmission.delete own, for the student', of(workshopSubmission.delete, (w) => w.workshopWork('submission')), 'ffffYn'],
  ['workshopSubmission.assess of a classmate, not given', of(workshopSubmission.assess, async (w) => w.workshopWork('assessment', await w.classmate())), 'YYYYnn'],
  ['workshopSubmission.assess before the phase', of(workshopSubmission.assess, (w) => w.workshopWork('submission')), 'fffffn'],
  ['workshopSubmission.evaluate', of(workshopSubmission.evaluate, (w) => w.workshopWork('evaluation')), 'YYYYfn'],
  ['workshopSubmission.evaluate before the phase', of(workshopSubmission.evaluate, (w) => w.workshopWork('assessment')), 'fffffn'],
]

test.each([...people, ...courses, ...activities, ...written])('%s', async (_name, make, expected) => {
  const world = await makeWorld()
  expect(await letters(world, await make(world))).toBe(expected + expected.at(-1))
})
