import { type Display, formatGrade, round, takesPoints, totals } from '../../shared/grades.ts'
import { me } from '../rights/facts.ts'
import type { Course } from './activities.ts'
import { type Context, inTransaction } from './context.ts'
import { plain, readCsv } from './csv.ts'
import type { Cell } from './download.ts'
import { fieldErrors, missing } from './errors.ts'
import * as gradebook from './gradebook.ts'
import { reaches } from './groups.ts'
import { ofFile } from './text.ts'

/** Grades to and from a spreadsheet. */

export type ExportOptions = { itemIds?: number[] | null; display?: Display | null; decimals?: number | null; feedback?: boolean; groupId?: number | null }

/** The grades of every active student the reader may see, for sendTable(). */
export async function gradesTable(ctx: Context, course: Course, options: ExportOptions = {}): Promise<{ head: string[]; rows: Cell[][] }> {
  const all = await gradebook.items(ctx, [course.id])
  const items = (options.itemIds ? all.filter((item) => options.itemIds?.includes(item.id)) : all).map((item) => ({ ...item, decimals: options.decimals ?? item.decimals }))
  const tree = await gradebook.tree(ctx, course.id)
  const shown = await gradebook.shown(ctx, course.id)
  const students = await gradebook.students(ctx, course, options.groupId)
  const ids = students.map((student) => student.id)
  const grades = await gradebook.gradesFor(ctx, all, ids)
  const feedback = <Value>(value: Value) => (options.feedback ? [value] : [])

  return {
    head: [
      'Name',
      'Email',
      ...items.flatMap((item) => [`${gradebook.itemTitle(item)} (${item.max_points})`, ...feedback(`${gradebook.itemTitle(item)} feedback`)]),
      'Total %',
      'Share marked %',
    ],
    rows: students.map((student) => {
      const own = grades.get(student.id) ?? {}
      const { percent, markedShare } = totals(tree, own)
      return [
        student.name,
        student.email,
        ...items.flatMap((item) => {
          const { points = null, feedback: words = null } = own[item.id] ?? {}
          return [points === null ? '' : formatGrade(shown, item, points, item.words, options.display ?? 'real'), ...feedback(words)]
        }),
        percent === null ? '' : round(percent, 2).toFixed(2),
        round(markedShare, 2).toFixed(2),
      ]
    }),
  }
}

/** shortcut: the import runs inside the request, so give it to a job before raising this. */
const mostRows = 1000

/** The first row of the file, and the rows under it with their numbers. */
export type GradeFile = { head: string[]; rows: string[][]; numbers: number[] }

const fail = (problems: string[]): never => fieldErrors({ file: problems.join('\n') })

/** One row for each student, with their email address. */
export function readGradeFile(bytes: Uint8Array): GradeFile {
  const { rows, numbers, separator } = readCsv(ofFile(bytes))
  // The quote that the export puts in front of a possible formula goes away again.
  const [head, ...others] = rows.map((row) => row.map((cell) => plain(cell, separator).trim()))
  if (!head || others.length === 0) return fail(['The file needs column names in the first row and at least one student under them.'])
  if (others.length > mostRows) return fail([`Import at most ${mostRows} rows at a time.`])
  return { head, rows: others, numbers: numbers.slice(1) }
}

/** What each column most likely holds, by its name: "email", "item-1", "feedback-1" or nothing. It understands the names in our own export. */
export function guessColumns(head: string[], items: gradebook.Item[]): string[] {
  const names = new Map([
    ['email', 'email'],
    ['email address', 'email'],
    ['e-mail', 'email'],
  ])
  for (const item of items) {
    const title = gradebook.itemTitle(item).toLowerCase()
    const all = [title, `${title} feedback`, `${title} (${item.max_points})`]
    const uses = [`item-${item.id}`, `feedback-${item.id}`, `item-${item.id}`]
    for (const [index, name] of all.entries()) if (!names.has(name)) names.set(name, uses[index] as string)
  }
  return head.map((name) => names.get(name.toLowerCase()) ?? '')
}

export type Imported = { saved: number; locked: number; overridden: number }

/**
 * Saves the grades. If any row has a problem, nothing is saved. Empty cells and locked grades stay as they are.
 *
 * @param map what each column holds, as guessColumns() gives it, or "new" for a new grade item with the name of the column
 * @param replace also change grades that were typed in the gradebook over the activity's own
 */
export async function importGrades(ctx: Context, course: Course, { head, rows, numbers }: GradeFile, map: string[], replace = false): Promise<Imported> {
  // One transaction, so a problem in a row also takes back the new grade items.
  return inTransaction(ctx, async (ctx) => {
    const email = map.indexOf('email')
    const columns = new Map([...map.entries()].filter(([, use]) => use !== '' && use !== 'email'))
    if (email === -1 || columns.size === 0) return fail(['Choose the column with the email address and at least one column with grades or feedback.'])

    for (const [column, use] of columns) if (use === 'new') columns.set(column, `item-${(await newItem(ctx, course.id, head[column] ?? '', column + 1)).id}`)
    if (new Set(columns.values()).size !== columns.size || map.lastIndexOf('email') !== email) return fail(['Two columns are used for the same thing. Choose each one once.'])

    const uses = [...columns].map(([column, use]) => {
      const [, kind, id] = /^(item|feedback)-(\d{1,15})$/.exec(use) ?? missing()
      return { column, kind, id: Number(id) }
    })
    await gradebook.hold(
      ctx,
      uses.map((use) => use.id),
    )
    const items = new Map((await gradebook.items(ctx, [course.id])).map((item) => [item.id, item]))
    const students = new Map((await gradebook.students(ctx, course)).map((student) => [student.email.toLowerCase(), student]))
    const ids = [...students.values()].map((student) => student.id)
    const grades = await gradebook.gradesFor(ctx, [...items.values()], ids)

    const changes: { item: gradebook.Item; studentId: number; points: number | null; feedback: string | null }[] = []
    const problems: string[] = []
    const seen = new Set<string>()
    const kept = { locked: 0, overridden: 0 }

    for (const [index, row] of rows.entries()) {
      const address = (row[email] ?? '').toLowerCase()
      const student = students.get(address)
      const cells = new Map<gradebook.Item, { points?: number; feedback?: string }>()
      let problem: string | null = null
      if (!student) problem = `no active student of this course has the email address "${address}"`
      else if (seen.has(address)) problem = 'this student is in the file twice'
      else if (student.id === me(ctx)) problem = 'you cannot mark your own work'
      seen.add(address)

      for (const { column, kind, id } of problem === null ? uses : []) {
        const value = row[column] ?? ''
        const item = items.get(id) ?? missing()
        if (kind === 'feedback') cells.set(item, { ...cells.get(item), feedback: value.slice(0, 20_000).toWellFormed() })
        else if (!['', '-', '–'].includes(value)) {
          const points = pointsOf(item, value)
          if (points === null) problem ??= `"${value}" is not a grade for ${gradebook.itemTitle(item)}`
          else cells.set(item, { ...cells.get(item), points })
        }
      }
      if (problem !== null || !student) {
        problems.push(`Row ${numbers[index]}: ${problem}.`)
        continue
      }

      for (const [item, cell] of cells) {
        const grade = grades.get(student.id)?.[item.id]
        const before = grade?.points ?? null
        const points = cell.points ?? before
        const feedback = cell.feedback || null
        if (points === before && (feedback === null || feedback === grade?.feedback)) continue

        if (gradebook.isLocked(item) || grade?.locked) kept.locked++
        else if (grade?.overridden && !replace && points !== before) kept.overridden++
        else changes.push({ item, studentId: student.id, points, feedback })
      }
    }

    if (problems.length > 0) return fail([...problems.slice(0, 10), ...(problems.length > 10 ? [`And ${problems.length - 10} more rows.`] : [])])

    for (const { item, studentId, points, feedback } of changes) {
      if (item.activity && !(await reaches(ctx, item.activity, studentId))) missing()
      await gradebook.record(ctx, item, studentId, points, { feedback, markerId: me(ctx), source: 'import' })
    }
    return { saved: changes.length, ...kept }
  })
}

/** "Oral test (20)" becomes the item "Oral test" with a maximum of 20. Without a number the maximum is 100. */
function newItem(ctx: Context, courseId: number, name: string, number: number): Promise<gradebook.Item> {
  const [, title = '', max] = /^(.*?)(?:\s*\((\d{1,5}(?:\.\d{1,2})?)\))?$/s.exec(name) ?? []
  return gradebook.addManualItem(ctx, courseId, { title: title.slice(0, 200).toWellFormed() || `Column ${number}`, max_points: Number(max ?? 0) || 100 })
}

/** A number, with a dot or a comma, or a word of the item's scale or its place from 1. Null when it is none of them. */
function pointsOf(item: gradebook.Item, value: string): number | null {
  if (item.type === 'scale') {
    const words = item.words ?? []
    const place = words.findIndex((word) => word.toLowerCase() === value.toLowerCase()) + 1 || (/^\d{1,4}$/.test(value) ? Number(value) : 0)
    return place >= 1 && place <= words.length ? place : null
  }
  const number = /^-?\d+(?:[.,]\d+)?$/.test(value) ? round(Number(value.replace(',', '.')), 2) : null
  return takesPoints(item) && number !== null && number >= item.min_points && number <= item.max_points ? number : null
}
