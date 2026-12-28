import { readFile } from 'node:fs/promises'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { SEPARATORS, type Separator, separators } from '../../../shared/gradebook.ts'
import { DISPLAYS, type Display, takesPoints } from '../../../shared/grades.ts'
import type { Course } from '../../core/activities.ts'
import type { PersonContext } from '../../core/context.ts'
import { cell } from '../../core/csv.ts'
import { type Cell, startDownload } from '../../core/download.ts'
import { fieldErrors } from '../../core/errors.ts'
import { disposition, onDisk, opened } from '../../core/files.ts'
import { type GradeFile, gradesTable, guessColumns, importGrades, readGradeFile } from '../../core/grade-files.ts'
import * as gradebook from '../../core/gradebook.ts'
import { asPerson, numberIn } from '../../core/http.ts'
import { slug } from '../../core/text.ts'
import { itemChoices, managedCourse, markedCourse } from './course.ts'

/** Grades to and from a spreadsheet. */

export async function choices(ctx: PersonContext, courseId: number) {
  const course = await markedCourse(ctx, courseId)
  return itemChoices(await gradebook.items(ctx, [course.id]))
}

/* Export */

export const http = (app: FastifyInstance): void => void app.get('/courses/:course/grades/export', asPerson(download))

const number = z
  .string()
  .regex(/^\d{1,15}$/)
  .transform(Number)
const several = z.union([z.array(number), number.transform((one) => [one])])

/** The choices stand in the address, and all of them may be left out. */
const asked = z.object({
  items: several.optional(),
  display: z.enum(Object.keys(DISPLAYS) as [Display, ...Display[]]).default('real'),
  decimals: number.pipe(z.number().max(5)).optional(),
  feedback: z.enum(['0', '1']).default('0'),
  separator: z.enum(separators).default('comma'),
  group: number.optional(),
})

async function download(ctx: PersonContext, request: FastifyRequest, reply: FastifyReply) {
  const course = await markedCourse(ctx, numberIn(request, 'course'))
  const { data } = asked.safeParse(request.query)
  if (!data) return fieldErrors({ export: 'These choices do not exist. Open the export page again.' })

  const { head, rows } = await gradesTable(ctx, course, {
    itemIds: data.items,
    display: data.display,
    decimals: data.decimals,
    feedback: data.feedback === '1',
    groupId: data.group,
  })
  await startDownload(ctx, 'grades.downloaded', { subject: ['course', course.id], courseId: course.id })
  const isTab = data.separator === 'tab'
  return reply
    .type(`${isTab ? 'text/plain' : 'text/csv'}; charset=utf-8`)
    .header('Content-Disposition', disposition(`${slug(course.code) || 'course'}-grades.${isTab ? 'txt' : 'csv'}`))
    .header('Cache-Control', 'private, no-store')
    .send(csv([head, ...rows], data.separator))
}

// shortcut: sendTable() of the core separates with commas only; use it here once it takes the separator.
function csv(rows: Cell[][], name: Separator): string {
  const separator = SEPARATORS[name]
  const quoted = (value: Cell) => {
    const text = cell(String(value ?? ''), separator)
    return /[",;\t\r\n ]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
  }
  // Excel reads the file as UTF-8 only with this mark at the start.
  return `\ufeff${rows.map((row) => `${row.map(quoted).join(separator)}\n`).join('')}`
}

/* Import */

/** Checked on every step, because the browser can send another file in between. */
async function fileOf(ctx: PersonContext, course: Course, upload: string): Promise<GradeFile> {
  const { path } = await opened(ctx, upload, { course, only: ['csv', 'txt'], maxKb: 2048, field: 'file' })
  return readGradeFile(await readFile(onDisk(path)))
}

/** The first rows, and what each column most likely holds. */
export async function readImport(ctx: PersonContext, courseId: number, upload: string) {
  const course = await managedCourse(ctx, courseId)
  const { head, rows } = await fileOf(ctx, course, upload)
  const items = (await gradebook.items(ctx, [course.id])).filter((item) => item.type !== 'none')
  return {
    head,
    preview: rows.slice(0, 5),
    count: rows.length,
    map: guessColumns(head, items),
    items: items.map((item) => ({ id: item.id, title: gradebook.itemTitle(item), takesPoints: takesPoints(item) })),
  }
}

export async function saveImport(ctx: PersonContext, courseId: number, { file, map, replace }: { file: string; map: string[]; replace: boolean }) {
  const course = await managedCourse(ctx, courseId)
  const table = await fileOf(ctx, course, file)
  return importGrades(ctx, course, table, map.slice(0, table.head.length), replace)
}
