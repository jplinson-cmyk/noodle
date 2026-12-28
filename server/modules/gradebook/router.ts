import { z } from 'zod'
import { upload } from '../../../shared/files.ts'
import {
  bulkForm,
  categoryForm,
  cells,
  columnKey,
  historyFilter,
  importMap,
  itemForm,
  lettersForm,
  outcomeForm,
  rowKey,
  savedMark,
  scaleForm,
  tableFilter,
  typedMark,
  weightsForm,
} from '../../../shared/gradebook.ts'
import { person, router } from '../../core/trpc.ts'
import { about } from './course.ts'
import * as files from './files.ts'
import { history } from './history.ts'
import * as items from './items.ts'
import * as marks from './marks.ts'
import * as reports from './reports.ts'
import * as scales from './scales.ts'
import * as setup from './setup.ts'
import * as single from './single.ts'
import * as table from './table.ts'

// The screens send 0 for an address that holds no number, which is then a 404.
const id = z.number().int().min(0)
const inCourse = z.object({ courseId: id })
const inGroup = inCourse.extend({ group: id.nullable() })
const onItem = inCourse.extend({ itemId: id })
const onCell = onItem.extend({ studentId: id })
const onRow = inCourse.extend({ key: rowKey, on: z.boolean() })
/** Null: the scales and letters of the site. */
const onSite = z.object({ courseId: id.nullable() })
const oneSide = inGroup
  .extend({ item: id.nullable(), student: id.nullable() })
  .refine(({ item, student }) => item === null || student === null, 'Choose a grade item or a student.')

export const gradebookRouter = router({
  /* A student's own pages */
  overview: person.query(({ ctx }) => reports.overview(ctx)),
  mine: person.input(inCourse).query(({ ctx, input }) => reports.mine(ctx, input.courseId)),

  /** What the top of every page of staff needs. */
  about: person.input(inCourse).query(({ ctx, input }) => about(ctx, input.courseId)),

  /* The grader report */
  table: person.input(inGroup.extend(tableFilter.shape)).query(({ ctx, input }) => table.table(ctx, input)),
  collapse: person.input(inCourse.extend({ column: columnKey, on: z.boolean() })).mutation(({ ctx, input }) => table.collapse(ctx, input)),
  mark: person.input(onCell.extend({ value: typedMark })).mutation(({ ctx, input }) => marks.saveMark(ctx, input)),
  details: person.input(onCell).query(({ ctx, input }) => marks.details(ctx, input)),
  saveDetails: person.input(onCell.extend(savedMark.shape)).mutation(({ ctx, input }) => marks.saveDetails(ctx, input)),
  useActivityMark: person.input(onCell).mutation(({ ctx, input }) => marks.useActivityMark(ctx, input)),
  fillZeros: person.input(onItem.extend(inGroup.shape)).mutation(({ ctx, input }) => items.fillZeros(ctx, input)),

  /* Grade items, and hiding and locking of items and categories. itemId: null for a new one. */
  item: person.input(inCourse.extend({ itemId: id.nullable() })).query(({ ctx, input }) => items.itemDialog(ctx, input.courseId, input.itemId)),
  saveItem: person.input(inCourse.extend({ itemId: id.nullable(), form: itemForm })).mutation(({ ctx, input }) => items.saveItem(ctx, input.courseId, input.itemId, input.form)),
  deleteItem: person.input(onItem).mutation(({ ctx, input }) => items.deleteItem(ctx, input.courseId, input.itemId)),
  release: person.input(onRow).mutation(({ ctx, input }) => items.release(ctx, input)),
  lock: person.input(onRow).mutation(({ ctx, input }) => items.lock(ctx, input)),

  /* The setup. categoryId: null for a new one, 0 for the course total. */
  setup: person.input(inCourse).query(({ ctx, input }) => setup.setup(ctx, input.courseId)),
  saveWeights: person.input(inCourse.extend(weightsForm.shape)).mutation(({ ctx, input }) => setup.saveWeights(ctx, input.courseId, input)),
  step: person.input(inCourse.extend({ key: rowKey, by: z.union([z.literal(1), z.literal(-1)]) })).mutation(({ ctx, input }) => setup.step(ctx, input)),
  moveTo: person
    .input(inCourse.extend({ keys: z.array(rowKey).max(1000), moveTo: id.nullable() }))
    .mutation(({ ctx, input }) => setup.moveTo(ctx, input.courseId, input.keys, input.moveTo)),
  category: person.input(inCourse.extend({ categoryId: id.nullable() })).query(({ ctx, input }) => setup.categoryDialog(ctx, input.courseId, input.categoryId)),
  saveCategory: person
    .input(inCourse.extend({ categoryId: id.nullable(), form: categoryForm }))
    .mutation(({ ctx, input }) => setup.saveCategory(ctx, input.courseId, input.categoryId, input.form)),
  deleteCategory: person.input(inCourse.extend({ categoryId: id })).mutation(({ ctx, input }) => setup.deleteCategory(ctx, input.courseId, input.categoryId)),

  /* Single view */
  single: person.input(oneSide).query(({ ctx, input }) => single.single(ctx, input)),
  saveSingle: person
    .input(oneSide.safeExtend({ rows: z.array(z.object({ id, shown: cells, typed: cells })).max(10_000) }))
    .mutation(({ ctx, input }) => single.saveSingle(ctx, input, input.rows)),
  fill: person.input(oneSide.safeExtend(bulkForm.shape)).mutation(({ ctx, input }) => single.fill(ctx, input, input)),

  /* Reports */
  user: person
    .input(inGroup.extend({ student: z.union([id, z.literal('all')]).nullable(), asStudent: z.boolean(), page: z.number().int().positive().catch(1) }))
    .query(({ ctx, input }) => reports.userReport(ctx, input)),
  summary: person.input(inGroup).query(({ ctx, input }) => reports.summary(ctx, input.courseId, input.group)),
  history: person.input(inGroup.extend(historyFilter.shape)).query(({ ctx, input }) => history(ctx, input)),

  /* Letters, scales and learning outcomes */
  letters: person.input(onSite).query(({ ctx, input }) => scales.letters(ctx, input.courseId)),
  saveLetters: person.input(onSite.extend({ form: lettersForm })).mutation(({ ctx, input }) => scales.saveLetters(ctx, input.courseId, input.form)),
  scales: person.input(onSite).query(({ ctx, input }) => scales.scales(ctx, input.courseId)),
  saveScale: person
    .input(onSite.extend({ scaleId: id.nullable(), ...scaleForm.shape }))
    .mutation(({ ctx, input: { courseId, scaleId, ...form } }) => scales.saveScale(ctx, courseId, scaleId, form)),
  deleteScale: person.input(onSite.extend({ scaleId: id })).mutation(({ ctx, input }) => scales.deleteScale(ctx, input.courseId, input.scaleId)),
  outcomes: person.input(inCourse).query(({ ctx, input }) => scales.outcomes(ctx, input.courseId)),
  saveOutcome: person
    .input(inCourse.extend({ outcomeId: id.nullable(), ...outcomeForm.shape }))
    .mutation(({ ctx, input: { courseId, outcomeId, ...form } }) => scales.saveOutcome(ctx, courseId, outcomeId, form)),
  deleteOutcome: person.input(inCourse.extend({ outcomeId: id })).mutation(({ ctx, input }) => scales.deleteOutcome(ctx, input.courseId, input.outcomeId)),

  /* Files. The download is in files.ts. */
  exportItems: person.input(inCourse).query(({ ctx, input }) => files.choices(ctx, input.courseId)),
  readImport: person.input(inCourse.extend({ file: upload })).mutation(({ ctx, input }) => files.readImport(ctx, input.courseId, input.file)),
  saveImport: person.input(inCourse.extend({ file: upload, map: importMap, replace: z.boolean() })).mutation(({ ctx, input }) => files.saveImport(ctx, input.courseId, input)),
})
