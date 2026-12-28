import { z } from 'zod'
import { cohortForm, enrolByEmail, enrolmentForm, enrolPeople, guestForm, manyEnrolmentsForm, methodKey, participantFilters, roleToTry, selfForm } from '../../../shared/people.ts'
import { bulkText } from '../../core/notify.ts'
import { person, router } from '../../core/trpc.ts'
import { course as rights } from '../../rights/index.ts'
import { noteVisit, openCourse, rolePage, standing, tryRole } from './course.ts'
import * as methods from './methods.ts'
import * as list from './participants.ts'
import * as profile from './profile.ts'

// The screens send 0 for an address that holds no number, which is then a 404.
const id = z.number().int().min(0)
const inCourse = z.object({ courseId: id })
const page = z.number().int().min(1).max(1_000_000).default(1).catch(1)
/** The ticked rows: ids of enrolments. */
const selected = inCourse.extend({ ids: z.array(id).max(100_000) })
const onEnrolment = inCourse.extend({ id })
const onMethod = inCourse.extend({ key: methodKey })
const listInput = inCourse.extend({
  ...participantFilters.shape,
  sort: z.enum(['name', 'email', 'last_accessed_at']).default('name').catch('name'),
  dir: z.enum(['asc', 'desc']).default('asc').catch('asc'),
  page,
  everyone: z.boolean().default(false),
})

export const peopleRouter = router({
  /* The list of people in a course */
  participants: person.input(listInput).query(async ({ ctx, input: { courseId, sort, dir, page, everyone, ...filters } }) => {
    const course = await openCourse(ctx, courseId, rights.seeParticipants)
    return list.readParticipants(ctx, course, filters, { sort, dir, page, everyone })
  }),
  matching: person
    .input(inCourse.extend(participantFilters.shape))
    .query(async ({ ctx, input: { courseId, ...filters } }) => list.matchingIds(ctx, await openCourse(ctx, courseId, rights.viewParticipants), filters)),

  /* With the ticked people */
  message: person
    .input(selected.extend({ text: bulkText }))
    .mutation(async ({ ctx, input }) => list.messageSelected(ctx, await openCourse(ctx, input.courseId, rights.viewParticipants), input.ids, input.text)),
  changeMany: person
    .input(selected.extend({ form: manyEnrolmentsForm }))
    .mutation(async ({ ctx, input }) => list.changeSelected(ctx, await openCourse(ctx, input.courseId, rights.update), input.ids, input.form)),
  endMany: person.input(selected).mutation(async ({ ctx, input }) => list.endSelected(ctx, await openCourse(ctx, input.courseId, rights.update), input.ids)),

  /* One person. Each asks for the right to that enrolment, too. */
  enrolment: person.input(onEnrolment).query(async ({ ctx, input }) => list.readEnrolment(ctx, await openCourse(ctx, input.courseId, rights.update), input.id)),
  saveEnrolment: person
    .input(onEnrolment.extend({ form: enrolmentForm }))
    .mutation(async ({ ctx, input }) => list.saveEnrolment(ctx, await openCourse(ctx, input.courseId, rights.update), input.id, input.form)),
  changeRole: person
    .input(onEnrolment.extend({ role: z.enum(['teacher', 'assistant', 'student']) }))
    .mutation(async ({ ctx, input }) => list.giveRole(ctx, await openCourse(ctx, input.courseId, rights.update), input.id, input.role)),
  end: person.input(onEnrolment).mutation(async ({ ctx, input }) => list.endOne(ctx, await openCourse(ctx, input.courseId, rights.update), input.id)),
  groups: person.input(onEnrolment).query(async ({ ctx, input }) => list.readGroups(ctx, await openCourse(ctx, input.courseId, rights.manageGroups), input.id)),
  saveGroups: person
    .input(onEnrolment.extend({ groups: z.array(id).max(1000) }))
    .mutation(async ({ ctx, input }) => list.saveGroups(ctx, await openCourse(ctx, input.courseId, rights.manageGroups), input.id, input.groups)),

  /* Enrolling. Each asks whether this person may give the role. */
  search: person
    .input(inCourse.extend({ text: z.string().trim().min(2).max(200) }))
    .query(async ({ ctx, input }) => list.searchPeople(ctx, await openCourse(ctx, input.courseId, rights.update), input.text)),
  enrol: person.input(inCourse.extend(enrolPeople.shape)).mutation(async ({ ctx, input }) => list.enrolChosen(ctx, await openCourse(ctx, input.courseId, rights.update), input)),
  enrolByEmail: person
    .input(inCourse.extend(enrolByEmail.shape))
    .mutation(async ({ ctx, input }) => list.enrolAddresses(ctx, await openCourse(ctx, input.courseId, rights.update), input)),

  /* The ways into a course */
  methods: person.input(inCourse).query(async ({ ctx, input }) => {
    await openCourse(ctx, input.courseId, rights.update)
    return methods.listMethods(ctx, input.courseId)
  }),
  method: person.input(onMethod).query(async ({ ctx, input }) => {
    await openCourse(ctx, input.courseId, rights.update)
    return methods.readMethod(ctx, input.courseId, input.key)
  }),
  switchMethod: person.input(onMethod.extend({ on: z.boolean() })).mutation(async ({ ctx, input }) => {
    await openCourse(ctx, input.courseId, rights.update)
    await methods.switchMethod(ctx, input.courseId, input.key, input.on)
  }),
  moveMethod: person.input(onMethod.extend({ step: z.union([z.literal(-1), z.literal(1)]) })).mutation(async ({ ctx, input }) => {
    await openCourse(ctx, input.courseId, rights.update)
    await methods.moveMethod(ctx, input.courseId, input.key, input.step)
  }),
  saveSelf: person.input(inCourse.extend({ form: selfForm })).mutation(async ({ ctx, input }) => {
    await openCourse(ctx, input.courseId, rights.update)
    await methods.saveSelf(ctx, input.courseId, input.form)
  }),
  saveGuest: person.input(inCourse.extend({ form: guestForm })).mutation(async ({ ctx, input }) => {
    await openCourse(ctx, input.courseId, rights.update)
    await methods.saveGuest(ctx, input.courseId, input.form)
  }),
  /** id: null for a new one. */
  saveCohort: person.input(inCourse.extend({ id: id.nullable(), form: cohortForm })).mutation(async ({ ctx, input }) => {
    await openCourse(ctx, input.courseId, rights.update)
    await methods.saveCohort(ctx, input.courseId, input.id, input.form)
  }),
  deleteCohort: person.input(onEnrolment).mutation(async ({ ctx, input }) => {
    await openCourse(ctx, input.courseId, rights.update)
    await methods.deleteCohort(ctx, input.courseId, input.id)
  }),

  /* Trying out a role. role: null to go back to one's own. */
  standing: person.input(inCourse).query(({ ctx, input }) => standing(ctx, input.courseId)),
  roles: person.input(inCourse).query(({ ctx, input }) => rolePage(ctx, input.courseId)),
  switchRole: person.input(inCourse.extend({ role: roleToTry.nullable() })).mutation(({ ctx, input }) => tryRole(ctx, input.courseId, input.role)),
  /** activityId: null for the page of the course itself. */
  visit: person.input(inCourse.extend({ activityId: id.nullable() })).mutation(({ ctx, input }) => noteVisit(ctx, input.courseId, input.activityId)),

  /* A person */
  profile: person.input(z.object({ id, courseId: id.nullable() })).query(({ ctx, input }) => profile.profile(ctx, input.id, input.courseId)),
  posts: person.input(z.object({ id, courseId: id.nullable(), starts: z.boolean().default(false), page })).query(({ ctx, input }) => profile.postsOf(ctx, input.id, input)),
  reports: person.query(({ ctx }) => profile.reports(ctx)),
})
