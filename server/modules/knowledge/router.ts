import { z } from 'zod'
import { categoryFields, commentFields, entryFields, importFields, pageFields, pageFiles, type WikiMap, wikiMaps } from '../../../shared/knowledge.ts'
import { limit } from '../../core/limits.ts'
import { person, router } from '../../core/trpc.ts'
import { activity as activityRights, allow } from '../../rights/index.ts'
import * as entries from './entries.ts'
import * as glossary from './glossary.ts'
import { importEntries } from './spreadsheet.ts'
import { openWiki, readPage } from './wiki.ts'
import { readMap } from './wiki-map.ts'
import * as pages from './wiki-pages.ts'
import { isStarted } from './wiki-type.ts'

const id = z.number().int().positive()
const inActivity = z.object({ activityId: id })
/** What stands in the address. Anybody can type there, so nonsense counts as nothing. */
const text = z.string().max(200).default('').catch('')
const page = z.number().int().min(1).max(1_000_000).default(1).catch(1)

const oneEntry = inActivity.extend({ id })
/** Null: a new one. */
const anEntry = inActivity.extend({ id: id.nullable() })

const glossaryRouter = router({
  list: person
    .input(inActivity.extend({ browse: text, letter: text, category: text, sort: text, search: text, fullText: z.boolean().default(true).catch(true), page }))
    .query(async ({ ctx, input }) => {
      if (input.search.trim() !== '') limit(`search glossaries|${ctx.user.id}`, 60, 60)
      return entries.readList(ctx, await glossary.openGlossary(ctx, input.activityId), input)
    }),
  entry: person.input(oneEntry.extend({ page })).query(({ ctx, input }) => entries.readEntry(ctx, input.activityId, input.id, input.page)),
  form: person.input(anEntry).query(({ ctx, input }) => entries.readForm(ctx, input.activityId, input.id)),
  save: person.input(anEntry.extend(entryFields.shape)).mutation(({ ctx, input: { activityId, id, ...values } }) => entries.save(ctx, activityId, id, values)),
  removeFile: person.input(oneEntry.extend({ fileId: id })).mutation(({ ctx, input }) => entries.removeFile(ctx, input.activityId, input.id, input.fileId)),
  approve: person.input(oneEntry.extend({ on: z.boolean() })).mutation(({ ctx, input }) => entries.approve(ctx, input.activityId, input.id, input.on)),
  remove: person.input(oneEntry).mutation(({ ctx, input }) => entries.remove(ctx, input.activityId, input.id)),
  comment: person.input(oneEntry.extend(commentFields.shape)).mutation(({ ctx, input }) => entries.addComment(ctx, input.activityId, input.id, input.body)),
  removeComment: person.input(oneEntry.extend({ commentId: id })).mutation(({ ctx, input }) => entries.removeComment(ctx, input.activityId, input.id, input.commentId)),

  print: person.input(inActivity).query(({ ctx, input }) => entries.readPrint(ctx, input.activityId)),
  /** For the links to entries in the text of a course: see useGlossaryLinks(). */
  words: person.input(z.object({ courseId: id })).query(({ ctx, input }) => glossary.wordsOf(ctx, input.courseId)),

  // ---- Teachers
  categories: person.input(inActivity).query(async ({ ctx, input }) => {
    await glossary.openToTeacher(ctx, input.activityId)
    return glossary.countedCategories(ctx, input.activityId)
  }),
  saveCategory: person.input(anEntry.extend(categoryFields.shape)).mutation(({ ctx, input }) => glossary.saveCategory(ctx, input.activityId, input.id, input.name)),
  removeCategory: person.input(oneEntry).mutation(({ ctx, input }) => glossary.removeCategory(ctx, input.activityId, input.id)),
  importEntries: person.input(inActivity.extend(importFields.shape)).mutation(({ ctx, input }) => importEntries(ctx, input.activityId, input.csv)),
})

/** One page: the activity, whose wiki in it, and the title. */
const inWiki = inActivity.extend({ space: z.string() })
const at = inWiki.extend({ title: z.string() })
const version = z.number().int().positive()

const wikiRouter = router({
  page: person
    .input(inActivity.extend({ space: z.string().optional().catch(undefined), title: z.string().optional().catch(undefined) }))
    .query(({ ctx, input }) => readPage(ctx, input.activityId, input)),
  map: person
    .input(
      at.extend({
        map: z
          .enum(Object.keys(wikiMaps) as WikiMap[])
          .default('list')
          .catch('list'),
      }),
    )
    .query(({ ctx, input: { map, ...at } }) => readMap(ctx, at, map)),

  // ---- Writing
  startWriting: person.input(at.extend({ force: z.boolean().default(false) })).mutation(({ ctx, input: { force, ...at } }) => pages.startWriting(ctx, at, force)),
  keepWriting: person.input(at).mutation(({ ctx, input }) => pages.keepWriting(ctx, input)),
  stopWriting: person.input(at).mutation(({ ctx, input }) => pages.stopWriting(ctx, input)),
  save: person.input(at.extend({ ...pageFields.shape, base: z.number().int().min(0) })).mutation(({ ctx, input: { body, base, ...at } }) => pages.savePage(ctx, at, body, base)),

  // ---- Versions
  history: person.input(at.extend({ page })).query(({ ctx, input: { page, ...at } }) => pages.readHistory(ctx, at, page)),
  versions: person.input(at.extend({ numbers: z.array(version).min(1).max(2) })).query(({ ctx, input: { numbers, ...at } }) => pages.readVersions(ctx, at, numbers)),
  restoreVersion: person.input(at.extend({ number: version })).mutation(({ ctx, input: { number, ...at } }) => pages.restoreVersion(ctx, at, number)),
  removeVersion: person.input(at.extend({ number: version })).mutation(({ ctx, input: { number, ...at } }) => pages.removeVersion(ctx, at, number)),

  // ---- Comments and files
  comments: person.input(at.extend({ page })).query(({ ctx, input: { page, ...at } }) => pages.readComments(ctx, at, page)),
  comment: person.input(at.extend(commentFields.shape)).mutation(({ ctx, input: { body, ...at } }) => pages.addComment(ctx, at, body)),
  removeComment: person.input(at.extend({ commentId: id })).mutation(({ ctx, input: { commentId, ...at } }) => pages.removeComment(ctx, at, commentId)),
  files: person.input(at).query(({ ctx, input }) => pages.readFiles(ctx, input)),
  addFiles: person.input(at.extend(pageFiles.shape)).mutation(({ ctx, input: { uploads, ...at } }) => pages.addFiles(ctx, at, uploads)),
  removeFile: person.input(at.extend({ fileId: id })).mutation(({ ctx, input: { fileId, ...at } }) => pages.removeFile(ctx, at, fileId)),

  // ---- Staff
  administration: person.input(inWiki).query(({ ctx, input }) => pages.readAdministration(ctx, input.activityId, input.space)),
  removePage: person.input(inWiki.extend({ pageId: id })).mutation(({ ctx, input }) => pages.removePage(ctx, input.activityId, input.space, input.pageId)),
  restorePage: person.input(inWiki.extend({ pageId: id })).mutation(({ ctx, input }) => pages.restorePage(ctx, input.activityId, input.space, input.pageId)),
  /** For the settings: the mode is fixed once somebody has written. */
  isStarted: person.input(inActivity).query(async ({ ctx, input }) => {
    const { activity } = await openWiki(ctx, input.activityId)
    allow(await activityRights.update(ctx, activity))
    return isStarted(ctx, input.activityId)
  }),
})

export const knowledgeRouter = router({ glossary: glossaryRouter, wiki: wikiRouter })
