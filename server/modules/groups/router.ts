import { z } from 'zod'
import { autoCreateForm, groupForm, groupingForm, groupingGroups, importForm } from '../../../shared/groups.ts'
import { person, router } from '../../core/trpc.ts'
import { course as rights } from '../../rights/index.ts'
import { openCourse } from '../people/course.ts'
import * as auto from './auto-create.ts'
import * as groupings from './groupings.ts'
import * as groups from './groups.ts'
import { importGroups } from './import.ts'
import * as members from './members.ts'
import { readOverview } from './overview.ts'

// The screens send 0 for an address that holds no number, which is then a 404.
const id = z.number().int().min(0)
const inCourse = z.object({ courseId: id })
const onGroup = inCourse.extend({ groupId: id })
const onGrouping = inCourse.extend({ groupingId: id })
const people = onGroup.extend({ people: z.array(id).max(100_000) })

export const groupsRouter = router({
  /* For everyone who marks: what is there. An assistant in a course with separate groups sees only their own. */
  list: person
    .input(inCourse.extend({ chosen: id.default(0) }))
    .query(async ({ ctx, input }) => groups.readGroups(ctx, await openCourse(ctx, input.courseId, rights.viewGroups), input.chosen)),
  groupings: person.input(inCourse).query(async ({ ctx, input }) => groupings.readGroupings(ctx, await openCourse(ctx, input.courseId, rights.viewGroups))),
  overview: person
    .input(inCourse.extend({ grouping: id.default(0), group: id.default(0) }))
    .query(async ({ ctx, input }) => readOverview(ctx, await openCourse(ctx, input.courseId, rights.viewGroups), input)),

  /* Groups. groupId null: a new one. */
  group: person.input(onGroup).query(async ({ ctx, input }) => {
    await openCourse(ctx, input.courseId, rights.manageGroups)
    return groups.readGroup(ctx, input.courseId, input.groupId)
  }),
  save: person.input(inCourse.extend({ groupId: id.nullable(), form: groupForm })).mutation(async ({ ctx, input }) => {
    await openCourse(ctx, input.courseId, rights.manageGroups)
    return groups.saveGroup(ctx, input.courseId, input.groupId, input.form)
  }),
  remove: person.input(onGroup).mutation(async ({ ctx, input }) => {
    await openCourse(ctx, input.courseId, rights.manageGroups)
    await groups.removeGroup(ctx, input.courseId, input.groupId)
  }),
  importFile: person.input(inCourse.extend(importForm.shape)).mutation(async ({ ctx, input }) => {
    await openCourse(ctx, input.courseId, rights.manageGroups)
    return importGroups(ctx, input.courseId, input.file as string)
  }),
  autoStart: person.input(inCourse).query(async ({ ctx, input }) => auto.readStart(ctx, await openCourse(ctx, input.courseId, rights.manageGroups))),
  autoCreate: person
    .input(inCourse.extend({ seed: z.number().int().min(0).max(0xffff_ffff), form: autoCreateForm }))
    .mutation(async ({ ctx, input }) => {
      await openCourse(ctx, input.courseId, rights.manageGroups)
      return auto.autoCreate(ctx, input.courseId, input.seed, input.form)
    }),

  /* Who is in a group. People who are not in the course are skipped. */
  members: person.input(onGroup).query(async ({ ctx, input }) => members.readMembers(ctx, await openCourse(ctx, input.courseId, rights.manageGroups), input.groupId)),
  addMembers: person.input(people).mutation(async ({ ctx, input }) => {
    await openCourse(ctx, input.courseId, rights.manageGroups)
    return members.add(ctx, input.courseId, input.groupId, input.people)
  }),
  removeMembers: person.input(people).mutation(async ({ ctx, input }) => {
    await openCourse(ctx, input.courseId, rights.manageGroups)
    return members.remove(ctx, input.courseId, input.groupId, input.people)
  }),

  /* Groupings: sets of groups. groupingId null: a new one. */
  grouping: person
    .input(onGrouping)
    .query(async ({ ctx, input }) => groupings.readGrouping(ctx, await openCourse(ctx, input.courseId, rights.manageGroups), input.groupingId)),
  saveGrouping: person.input(inCourse.extend({ groupingId: id.nullable(), form: groupingForm })).mutation(async ({ ctx, input }) => {
    await openCourse(ctx, input.courseId, rights.manageGroups)
    await groupings.saveGrouping(ctx, input.courseId, input.groupingId, input.form)
  }),
  chooseGroups: person
    .input(onGrouping.extend(groupingGroups.shape))
    .mutation(async ({ ctx, input }) => groupings.chooseGroups(ctx, await openCourse(ctx, input.courseId, rights.manageGroups), input.groupingId, input.groups)),
  removeGrouping: person.input(onGrouping).mutation(async ({ ctx, input }) => {
    await openCourse(ctx, input.courseId, rights.manageGroups)
    await groupings.removeGrouping(ctx, input.courseId, input.groupingId)
  }),
})
