import { type SqlBool, sql } from 'kysely'
import type { z } from 'zod'
import type { tableFilter } from '../../../shared/gradebook.ts'
import { formatGrade, formatPercent, formatTotal, type Shown, takesPoints, totals, treeRows } from '../../../shared/grades.ts'
import type { Course } from '../../core/activities.ts'
import type { PersonContext } from '../../core/context.ts'
import { files } from '../../core/files.ts'
import * as gradebook from '../../core/gradebook.ts'
import { preferences } from '../../core/preferences.ts'
import { contains } from '../../core/text.ts'
import { markedCourse } from './course.ts'
import { rangeOf } from './marks.ts'

/** The grader report: students down, grade items across, grouped by category. */

type Filter = z.infer<typeof tableFilter> & { courseId: number; group: number | null }

const collapsedOf = (courseId: number) => `grades.collapsed.${courseId}`

export const itemsIn = (tree: gradebook.GradeTree): gradebook.Item[] => treeRows(tree).flatMap((row) => (row.kind === 'item' ? [row.node] : []))
/** The id a total has in totals(): 0 for the course total. */
export const totalId = (tree: gradebook.GradeTree, category: gradebook.GradeCategory): number => (category.id === tree.root.id ? 0 : category.id)

/** inside: the categories around the column, the outer one first. */
type Column = { key: string; inside: gradebook.GradeCategory[] } & ({ kind: 'item'; node: gradebook.Item } | { kind: 'total'; node: gradebook.GradeCategory })

/** The columns from left to right. */
function columnsOf(tree: gradebook.GradeTree): Column[] {
  const around: gradebook.GradeCategory[] = []
  return treeRows(tree).flatMap((row): Column[] => {
    if (row.kind === 'category') {
      around.push(row.node)
      return []
    }
    const inside = [...around]
    if (row.kind === 'item') return [{ kind: row.kind, node: row.node, key: `item-${row.node.id}`, inside }]
    around.pop()
    return [{ kind: row.kind, node: row.node, key: `total-${totalId(tree, row.node)}`, inside }]
  })
}

/** One line of headings for each level of categories. */
function headingsOf(tree: gradebook.GradeTree, columns: Column[]) {
  const levels = Math.max(0, ...columns.map((column) => column.inside.length))
  return Array.from({ length: levels }, (_, level) => {
    const line: { category: ReturnType<typeof heading> | null; span: number }[] = []
    for (const { inside } of columns) {
      const category = inside[level]
      const last = line.at(-1)
      if (last && last.category?.id === category?.id) last.span++
      else line.push({ category: category ? heading(tree, category) : null, span: 1 })
    }
    return line
  })
}

function heading(tree: gradebook.GradeTree, category: gradebook.GradeCategory) {
  const items = treeRows(tree, category).flatMap((row) => (row.kind === 'item' ? [row.node] : []))
  return {
    id: category.id,
    name: category.name ?? '',
    isEmpty: items.length === 0,
    /** All of it. */
    isHidden: items.every((item) => !item.is_visible),
    isLocked: items.every(gradebook.isLocked),
  }
}

const people = async (ctx: PersonContext, course: Course, { search, first, last, group }: Filter) => {
  // Without its accent.
  const initial = (word: ReturnType<typeof sql>) => sql<string>`upper(left(normalize(${word}, NFD), 1))`
  let query = ctx.db.selectFrom('users').where(await gradebook.studentsWhere(ctx, course, 'users.id', group))
  if (search !== '') query = query.where((eb) => eb.or([contains<'users'>('users.name', search)(eb), contains<'users'>('users.email', search)(eb)]))
  if (first !== '') query = query.where(sql<SqlBool>`${initial(sql`trim(users.name)`)} = ${first}`)
  if (last !== '') query = query.where(sql<SqlBool>`${initial(sql`regexp_replace(trim(users.name), '^.* ', '')`)} = ${last}`)
  return query
}

/** What the list is sorted by, before the name. */
async function orderOf(ctx: PersonContext, course: Course, sort: string) {
  if (sort === 'name') return null
  if (sort === 'last') return sql`lower(regexp_replace(trim(users.name), '^.* ', ''))`
  const item = await gradebook.findItem(ctx, Number(sort), course.id)
  // Nobody marked counts as lowest. Below that comes nothing, whatever the minimum of the item is.
  return sql`coalesce((select max(points) from grades where grades.user_id = users.id and ${await gradebook.reachable(ctx, [item])}), -100001)`
}

export async function table(ctx: PersonContext, filter: Filter) {
  const { courseId, group, sort, dir, perPage } = filter
  const course = await markedCourse(ctx, courseId)
  const tree = await gradebook.tree(ctx, course.id)
  const items = itemsIn(tree)
  const shown = await gradebook.shown(ctx, course.id)

  const query = await people(ctx, course, filter)
  const { total } = await query.select(sql<number>`count(*)`.as('total')).executeTakeFirstOrThrow()
  const page = Math.min(filter.page, Math.max(1, Math.ceil(total / perPage)))
  const order = await orderOf(ctx, course, sort)
  const sorted = order === null ? query.orderBy('users.name', dir) : query.orderBy(order, dir).orderBy('users.name')
  const students = await sorted
    .select(['users.id', 'users.name', 'users.email', 'users.avatar_file_id'])
    .orderBy('users.id')
    .limit(perPage)
    .offset((page - 1) * perPage)
    .execute()

  const grades = await gradebook.gradesFor(
    ctx,
    items,
    students.map((student) => student.id),
  )
  const collapsed = await preferences.get<string[]>(ctx, ctx.user.id, collapsedOf(course.id), [])
  const all = columnsOf(tree)
  const columns = all.filter((column) => !collapsed.includes(column.key))

  // Over everyone the reader may see, not only this page.
  const everyone = await gradebook.studentsWhere(ctx, course, 'grades.user_id', group)
  const averages = await gradebook.statistics(ctx, items, everyone)
  const totalAverages = await gradebook.totalStatistics(ctx, tree, items, everyone)

  return {
    hasItems: items.length > 0,
    total,
    page,
    headings: headingsOf(tree, columns),
    columns: columns.map((column) =>
      column.kind === 'item'
        ? { kind: column.kind, key: column.key, ...itemColumn(column.node), average: itemAverage(shown, column.node, averages[column.node.id]) }
        : {
            kind: column.kind,
            key: column.key,
            id: totalId(tree, column.node),
            title: totalTitle(tree, column.node),
            average: totalAverage(shown, column.node, totalAverages[totalId(tree, column.node)]),
          },
    ),
    folded: all
      .filter((column) => collapsed.includes(column.key))
      .map((column) => ({ key: column.key, title: column.kind === 'item' ? gradebook.itemTitle(column.node) : totalTitle(tree, column.node) })),
    students: students.map((student) => {
      const own = grades.get(student.id) ?? {}
      const { percent, markedShare, categories } = totals(tree, own)
      return {
        id: student.id,
        name: student.name,
        email: student.email,
        picture: student.avatar_file_id === null ? null : files.url({ id: student.avatar_file_id }),
        isMe: student.id === ctx.user.id,
        marks: Object.fromEntries(items.flatMap((item) => (own[item.id] ? [[item.id, markView(shown, item, own[item.id] as gradebook.MarkedGrade)]] : []))),
        totals: Object.fromEntries(
          columns.flatMap((column) => (column.kind === 'total' ? [[totalId(tree, column.node), formatTotal(shown, column.node, categories[totalId(tree, column.node)])]] : [])),
        ),
        percent: formatPercent(percent),
        markedShare: formatPercent(markedShare),
      }
    }),
  }
}

export const totalTitle = (tree: gradebook.GradeTree, category: gradebook.GradeCategory): string => (totalId(tree, category) === 0 ? 'Course total' : `${category.name} total`)

const itemColumn = (item: gradebook.Item) => ({
  ...rangeOf(item),
  id: item.id,
  title: gradebook.itemTitle(item),
  activityId: item.activity_id,
  words: item.words,
  /** A weight of 0. */
  isLeftOut: item.weight === 0,
  isReleased: item.is_visible,
  isLocked: gradebook.isLocked(item),
})

const markView = (shown: Shown, item: gradebook.Item, grade: gradebook.MarkedGrade) => ({
  points: grade.points,
  text: takesPoints(item) ? formatGrade(shown, item, grade.points, item.words) : '–',
  by: grade.marker_name,
  isOverridden: grade.overridden,
  isHidden: grade.is_hidden,
  isLocked: grade.locked,
  isExcluded: grade.excluded,
  hasFeedback: grade.feedback !== null,
})

/** The average of a scale is no word, so it is a number. */
const itemAverage = (shown: Shown, item: gradebook.Item, of: gradebook.Statistics | undefined) =>
  of && takesPoints(item) ? { text: item.type === 'scale' ? of.average.toFixed(2) : formatGrade(shown, item, of.average), marks: of.marks, percent: null } : null

const totalAverage = (shown: Shown, category: gradebook.GradeCategory, of: gradebook.TotalStatistics | undefined) =>
  of ? { text: formatTotal(shown, category, of), marks: of.marks, percent: formatPercent(of.percent) } : null

/** Kept for this person and course, so the table looks the same next time. */
export async function collapse(ctx: PersonContext, { courseId, column, on }: { courseId: number; column: string; on: boolean }): Promise<void> {
  const course = await markedCourse(ctx, courseId)
  const before = await preferences.get<string[]>(ctx, ctx.user.id, collapsedOf(course.id), [])
  const wanted = new Set(on ? [...before, column] : before.filter((key) => key !== column))
  // Columns that are gone by now drop out.
  const keys = columnsOf(await gradebook.tree(ctx, course.id)).map(({ key }) => key)
  await preferences.set(
    ctx,
    ctx.user.id,
    collapsedOf(course.id),
    keys.filter((key) => wanted.has(key)),
  )
}
