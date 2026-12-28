import { z } from 'zod'
import { commentSchema, entriesPerPage, fieldSchema, importSchema, isFile, presetSchema, sortingSchema, templatesSchema } from '../../../shared/records.ts'
import { presetContent, readyPresets } from '../../../shared/records-presets.ts'
import { limit } from '../../core/limits.ts'
import { person, router } from '../../core/trpc.ts'
import { groupsToAddFor, openDatabase, openToStaff, openToTeacher } from './database.ts'
import * as entries from './entries.ts'
import * as setUp from './fields.ts'
import { applyPreset, readPreset } from './presets.ts'
import { importEntries } from './spreadsheet.ts'

/** 0 is what the page sends for nonsense in its address, and nothing has that number. */
const id = z.number().int().min(0)
const inDatabase = z.object({ activityId: id })
const oneEntry = inDatabase.extend({ id })
/** Null is the entry that comes by itself: the newest, or a new one. */
const anEntry = inDatabase.extend({ id: id.nullable() })
const several = inDatabase.extend({ ids: z.array(id).min(1).max(entriesPerPage) })

/** What stands in the address of the list. Anybody can type there, so nonsense counts as nothing. */
const listing = inDatabase.extend({
  search: z.string().max(200).default('').catch(''),
  sort: z.string().max(20).default('').catch(''),
  dir: z.enum(['asc', 'desc']).nullable().default(null).catch(null),
  waiting: z.boolean().default(false).catch(false),
  filters: z.record(z.string(), z.string().max(200)).default({}).catch({}),
  group: id.nullable().default(null).catch(null),
  page: z.number().int().min(1).max(1_000_000).default(1).catch(1),
})

export const recordsRouter = router({
  // ---- Entries

  list: person.input(listing).query(async ({ ctx, input }) => {
    if (input.search.trim() || Object.values(input.filters).some((one) => one.trim())) limit(`search database entries|${ctx.user.id}`, 60, 60)
    return entries.readList(ctx, await openDatabase(ctx, input.activityId), input)
  }),
  single: person.input(anEntry).query(async ({ ctx, input }) => entries.readSingle(ctx, await openDatabase(ctx, input.activityId), input.id)),
  form: person.input(anEntry).query(async ({ ctx, input }) => entries.readForm(ctx, await openDatabase(ctx, input.activityId), input.id)),

  /** entry: what entrySchema() describes. It takes the fields of this database to check it. */
  save: person.input(anEntry.extend({ entry: z.record(z.string(), z.unknown()) })).mutation(({ ctx, input }) => entries.save(ctx, input.activityId, input.id, input.entry)),
  approve: person.input(several.extend({ on: z.boolean() })).mutation(({ ctx, input }) => entries.approve(ctx, input.activityId, input.ids, input.on)),
  remove: person.input(several).mutation(({ ctx, input }) => entries.remove(ctx, input.activityId, input.ids)),
  comment: person.input(oneEntry.extend(commentSchema.shape)).mutation(({ ctx, input }) => entries.addComment(ctx, input.activityId, input.id, input.body)),
  removeComment: person.input(oneEntry.extend({ commentId: id })).mutation(({ ctx, input }) => entries.removeComment(ctx, input.activityId, input.id, input.commentId)),

  // ---- Setting it up: teachers

  fields: person.input(inDatabase).query(async ({ ctx, input }) => {
    const { set, fields } = await openToTeacher(ctx, input.activityId)
    return { fields, sorting: { sort_by: set.sort_by, sort_descending: set.sort_descending } }
  }),
  saveField: person
    .input(inDatabase.extend({ fieldId: id.nullable(), field: fieldSchema }))
    .mutation(({ ctx, input }) => setUp.saveField(ctx, input.activityId, input.fieldId, input.field)),
  removeField: person.input(inDatabase.extend({ fieldId: id })).mutation(({ ctx, input }) => setUp.removeField(ctx, input.activityId, input.fieldId)),
  moveField: person
    .input(inDatabase.extend({ fieldId: id, by: z.union([z.literal(1), z.literal(-1)]) }))
    .mutation(({ ctx, input }) => setUp.moveField(ctx, input.activityId, input.fieldId, input.by)),
  saveSorting: person.input(inDatabase.extend(sortingSchema.shape)).mutation(({ ctx, input: { activityId, ...values } }) => setUp.saveSorting(ctx, activityId, values)),

  /** With the newest entry, to show what a layout makes of it. */
  templates: person.input(inDatabase).query(async ({ ctx, input }) => {
    const place = await openToTeacher(ctx, input.activityId)
    const { entry } = await entries.readSingle(ctx, place, null)
    return { fields: place.fields, templates: { list_template: place.set.list_template, single_template: place.set.single_template }, sample: entry }
  }),
  saveTemplates: person.input(inDatabase.extend(templatesSchema.shape)).mutation(async ({ ctx, input: { activityId, ...templates } }) => {
    await openToTeacher(ctx, activityId)
    await ctx.db
      .updateTable('record_sets')
      .set({ ...templates, updated_at: new Date() })
      .where('activity_id', '=', activityId)
      .execute()
  }),

  presets: person.input(inDatabase).query(async ({ ctx, input }) => {
    const { set, fields } = await openToTeacher(ctx, input.activityId)
    return { hasFields: fields.length > 0, hasTemplates: set.list_template !== null || set.single_template !== null }
  }),
  /** The answer of both: how many fields are new. */
  usePreset: person
    .input(inDatabase.extend({ preset: z.enum(Object.keys(readyPresets) as (keyof typeof readyPresets)[]) }))
    .mutation(({ ctx, input }) => applyPreset(ctx, input.activityId, presetContent.parse(readyPresets[input.preset]))),
  usePresetFile: person.input(inDatabase.extend(presetSchema.shape)).mutation(async ({ ctx, input }) => {
    await openToTeacher(ctx, input.activityId)
    return applyPreset(ctx, input.activityId, await readPreset(ctx, input.preset as string))
  }),

  // ---- A spreadsheet: teachers and assistants

  importForm: person.input(inDatabase).query(async ({ ctx, input }) => {
    const place = await openToStaff(ctx, input.activityId)
    return {
      columns: place.fields.filter((field) => !isFile(field)),
      leftOut: place.fields.filter((field) => isFile(field) && field.is_required).map((field) => field.name),
      groups: await groupsToAddFor(ctx, place),
    }
  }),
  /** Answers with the number of new entries. */
  importRows: person.input(inDatabase.extend(importSchema.shape)).mutation(({ ctx, input }) => importEntries(ctx, input.activityId, input.csv as string, input.group)),
})
