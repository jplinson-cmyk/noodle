import { z } from 'zod'
import { upload } from '../../../shared/files.ts'
import { courseChoices, eventForm, fileViews, importForm, itemName, maxPrivateFiles, textBlock, timelineChoices } from '../../../shared/home.ts'
import { calendarToken, eventTypes } from '../../core/calendar.ts'
import { missing } from '../../core/errors.ts'
import { settings } from '../../core/settings.ts'
import { open, person, router } from '../../core/trpc.ts'
import { isYes, course as mayCourse } from '../../rights/index.ts'
import { latestBadges, latestFiles, recentItems } from './blocks.ts'
import { hideTypes, readCalendarPage, readEventForm, removeEvent, saveEvent, upcoming } from './calendar.ts'
import { chooseCourses, courseOverview, flagCourse } from './courses.ts'
import { readFront } from './front.ts'
import { addCalendar, dropCalendar, fetchCalendar, importedCalendars } from './imports.ts'
import { addBlock, clearDashboard, placeBlock, readDashboard, removeBlock, writeText } from './layout.ts'
import { addFiles, chooseDisplay, createFolder, deleteItem, moveItem, readPrivateFiles, renameItem } from './private-files.ts'
import { chooseTimeline, timeline } from './timeline.ts'

const id = z.number().int().min(1)
const page = z.number().int().min(1).max(1_000_000)
const block = z.object({ key: z.string().max(60) })
const item = z.object({ kind: z.enum(['file', 'folder']), id })
/** What somebody typed in the address. */
const typed = z.string().max(100)
const hidden = z.array(z.enum(eventTypes)).max(eventTypes.length)

export const homeRouter = router({
  front: open.input(z.object({ page })).query(({ ctx, input }) => readFront(ctx, input.page)),

  // ---- The Dashboard

  dashboard: person.query(({ ctx }) => readDashboard(ctx)),
  addBlock: person.input(z.object({ type: z.string().max(40) })).mutation(({ ctx, input }) => addBlock(ctx, input.type)),
  placeBlock: person
    .input(block.extend({ region: z.enum(['main', 'side']), position: z.number().int().min(0).max(1000) }))
    .mutation(({ ctx, input }) => placeBlock(ctx, input.key, input.region, input.position)),
  writeText: person.input(block.extend(textBlock.shape)).mutation(({ ctx, input: { key, ...text } }) => writeText(ctx, key, text)),
  removeBlock: person.input(block).mutation(({ ctx, input }) => removeBlock(ctx, input.key)),
  resetDashboard: person.mutation(({ ctx }) => clearDashboard(ctx, ctx.user.id)),

  courses: person.input(z.object({ search: typed, page })).query(({ ctx, input }) => courseOverview(ctx, input.search, input.page)),
  chooseCourses: person.input(courseChoices.partial()).mutation(({ ctx, input }) => chooseCourses(ctx, input)),
  flagCourse: person
    .input(z.object({ courseId: id, starred: z.boolean().optional(), hidden: z.boolean().optional() }))
    .mutation(({ ctx, input: { courseId, ...flag } }) => flagCourse(ctx, courseId, flag)),
  /** The page My courses, which a site can turn off. */
  myCourses: person.query(async ({ ctx }) => ((await settings.get(ctx, 'my_courses_enabled')) ? { canCreate: isYes(await mayCourse.create(ctx)) } : missing())),

  timeline: person.query(({ ctx }) => timeline(ctx)),
  chooseTimeline: person.input(timelineChoices.partial()).mutation(({ ctx, input }) => chooseTimeline(ctx, input)),
  recent: person.query(({ ctx }) => recentItems(ctx)),
  badges: person.query(({ ctx }) => latestBadges(ctx)),
  latestFiles: person.query(({ ctx }) => latestFiles(ctx)),
  upcoming: person.query(({ ctx }) => upcoming(ctx)),

  // ---- The calendar

  /** What makes no sense in view, month and day falls back to this month or today. hidden null: what the person switched off before. */
  calendar: person
    .input(z.object({ view: typed, month: typed, day: typed, courseId: id.nullable(), hidden: hidden.nullable() }))
    .query(({ ctx, input }) => readCalendarPage(ctx, input)),
  hideTypes: person.input(z.object({ hidden })).mutation(({ ctx, input }) => hideTypes(ctx, input.hidden)),

  eventForm: person.input(z.object({ id: id.nullable(), day: typed.nullable() })).query(({ ctx, input }) => readEventForm(ctx, input.id, input.day)),
  saveEvent: person.input(z.object({ id: id.nullable(), form: eventForm })).mutation(({ ctx, input }) => saveEvent(ctx, input.id, input.form)),
  deleteEvent: person.input(z.object({ id, wholeSeries: z.boolean() })).mutation(({ ctx, input }) => removeEvent(ctx, input.id, input.wholeSeries)),

  /** The address that other calendar programs follow, without its options: see exportQuery. renew: the old one stops working at once. */
  calendarAddress: person.input(z.object({ renew: z.boolean() })).mutation(async ({ ctx, input }) => ({ path: `/calendar/feed/${await calendarToken(ctx, input.renew)}.ics` })),

  importedCalendars: person.query(({ ctx }) => importedCalendars(ctx)),
  importCalendar: person.input(importForm).mutation(({ ctx, input }) => addCalendar(ctx, input)),
  updateCalendar: person.input(z.object({ id })).mutation(({ ctx, input }) => fetchCalendar(ctx, input.id)),
  removeCalendar: person.input(z.object({ id })).mutation(({ ctx, input }) => dropCalendar(ctx, input.id)),

  // ---- Private files

  privateFiles: person.query(({ ctx }) => readPrivateFiles(ctx)),
  chooseDisplay: person.input(z.object({ display: z.enum(fileViews) })).mutation(({ ctx, input }) => chooseDisplay(ctx, input.display)),
  addFiles: person
    .input(z.object({ folderId: id.nullable(), uploads: z.array(upload).min(1).max(maxPrivateFiles) }))
    .mutation(({ ctx, input }) => addFiles(ctx, input.folderId, input.uploads)),
  createFolder: person.input(itemName.extend({ parentId: id.nullable() })).mutation(({ ctx, input }) => createFolder(ctx, input.parentId, input.name)),
  renameItem: person.input(item.extend(itemName.shape)).mutation(({ ctx, input }) => renameItem(ctx, input.kind, input.id, input.name)),
  moveItem: person.input(item.extend({ into: id.nullable() })).mutation(({ ctx, input }) => moveItem(ctx, input.kind, input.id, input.into)),
  deleteItem: person.input(item).mutation(({ ctx, input }) => deleteItem(ctx, input.kind, input.id)),
})
