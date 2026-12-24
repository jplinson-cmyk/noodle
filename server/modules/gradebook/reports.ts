import { formatGrade, formatPercent, formatTotal, makeTree, round, type Shown, type Totals, takesPoints, totals, treeRows } from '../../../shared/grades.ts'
import { activityTypeOf, type Course } from '../../core/activities.ts'
import type { Context, PersonContext } from '../../core/context.ts'
import { missing } from '../../core/errors.ts'
import { files } from '../../core/files.ts'
import * as gradebook from '../../core/gradebook.ts'
import { type OwnDates, ownDates } from '../../core/own-dates.ts'
import { oneOf } from '../../core/standing.ts'
import { activity as activities, allow, currentEnrolments, onlyAllowed, course as rights } from '../../rights/index.ts'
import { findCourse, markedCourse } from './course.ts'
import { itemsIn, totalId, totalTitle } from './table.ts'

/** The grades of one person as a page: their own, and the same for staff. */

const categoriesOf = (ctx: Context, courseIds: number[]): Promise<gradebook.GradeCategory[]> =>
  ctx.db.selectFrom('grade_categories').selectAll().where('course_id', '=', oneOf(courseIds)).execute()

type Marks = Record<number, gradebook.Grade | null | undefined>
/** canOpen: the ids of the activities whose name may be a link. Null: all of them. dates: those of this student. */
type Reader = { isStaff: boolean; canOpen: Set<number> | null; dates: (activity: NonNullable<gradebook.Item['activity']>) => OwnDates }

const plain = (value: number) => String(round(value, 2))
const share = (value: number | undefined) => (value === undefined ? '–' : formatPercent(value))
const passes = (points: number | null | undefined, pass: number | null) => (points == null || pass === null ? null : { isPassed: round(points, 2) >= pass, mark: plain(pass) })

/** worked: null when the course keeps its totals for now. */
type Told = { shown: Shown; tree: gradebook.GradeTree; marks: Marks; worked: Totals | null; reader: Reader }

const report = (told: Told) =>
  treeRows(told.tree).flatMap((row): (ReturnType<typeof itemLine> | ReturnType<typeof totalLine> | { kind: 'category'; id: number; title: string; depth: number })[] => {
    if (row.kind === 'item') return [itemLine(told, row.node, row.depth)]
    // A category with nothing to show stays out, so its name gives nothing away.
    if (row.node.id !== told.tree.root.id && !treeRows(told.tree, row.node).some((one) => one.kind === 'item')) return []
    return [row.kind === 'total' ? totalLine(told, row.node, row.depth) : { kind: row.kind, id: row.node.id, title: row.node.name ?? '', depth: row.depth }]
  })

function totalLine({ shown, tree, worked }: Told, category: gradebook.GradeCategory, depth: number) {
  const id = totalId(tree, category)
  const total = worked?.categories[id]
  return {
    kind: 'total' as const,
    id,
    title: totalTitle(tree, category),
    depth,
    grade: formatTotal(shown, category, total),
    pass: passes(total?.points, category.pass_points),
    range: total ? `${plain(total.min)}–${plain(total.max)}` : '–',
    percent: formatPercent(total?.percent ?? null),
  }
}

function itemLine({ shown, marks, worked, reader }: Told, item: gradebook.Item, depth: number) {
  const grade = marks[item.id]
  const points = takesPoints(item) ? (grade?.points ?? null) : null
  const weight = worked?.shares[item.id]
  const part = points === null ? null : (points - item.min_points) / (item.max_points - item.min_points)
  const type = item.activity && activityTypeOf(item.activity)
  return {
    kind: 'item' as const,
    id: item.id,
    title: gradebook.itemTitle(item),
    depth,
    activity:
      item.activity && type
        ? {
            id: item.activity.id,
            icon: type.icon,
            category: type.category,
            isOpen: reader.canOpen === null || reader.canOpen.has(item.activity.id),
            due_at: reader.dates(item.activity).due_at,
          }
        : null,
    isHidden: reader.isStaff && (!item.is_visible || (grade?.is_hidden ?? false)),
    weight: share(weight),
    /** Null: it can have a mark, and has none yet. */
    grade: points === null && takesPoints(item) ? null : formatGrade(shown, item, points, item.words),
    pass: passes(points, item.pass_points),
    isExcluded: grade?.excluded ?? false,
    range: !takesPoints(item) ? '–' : item.type === 'scale' ? `${item.words?.[0]}–${item.words?.at(-1)}` : `${plain(item.min_points)}–${plain(item.max_points)}`,
    percent: formatPercent(part === null ? null : 100 * part),
    feedback: grade?.feedback ?? null,
    contribution: share(weight === undefined || part === null ? undefined : weight * part),
  }
}

/** A student's own page. */
export async function mine(ctx: PersonContext, courseId: number) {
  const course = await findCourse(ctx, courseId)
  allow(await rights.viewOwnGradebook(ctx, course))
  const items = await gradebook.listedFor(ctx, [course.id], ctx.user.id)
  const tree = makeTree(await categoriesOf(ctx, [course.id]), items as gradebook.Item[])
  const marks = gradebook.gradesByItem(items)
  const worked = (await gradebook.showsTotals(ctx, course.id, ctx.user.id)) ? totals(tree, marks) : null
  const open = await onlyAllowed(
    items.flatMap((item) => item.activity ?? []),
    (activity) => activities.view(ctx, activity),
  )
  const datesOf = await ownDates(ctx, { courseIds: [course.id] }, [ctx.user.id])
  const reader: Reader = { isStaff: false, canOpen: new Set(open.map((one) => one.id)), dates: (activity) => datesOf(activity, ctx.user.id) }
  return {
    /** The course shows no totals while a grade is hidden. */
    isKept: worked === null,
    /** Null: nothing that counts is marked. */
    percent: worked === null || worked.percent === null ? null : formatPercent(worked.percent),
    markedShare: formatPercent(worked?.markedShare ?? 0),
    rows: items.length === 0 ? [] : report({ shown: await gradebook.shown(ctx, course.id), tree, marks, worked, reader }),
  }
}

/** Every course where this person learns or marks. */
export async function overview(ctx: PersonContext) {
  const courses = await ctx.db
    .selectFrom('courses')
    .selectAll()
    .where('id', 'in', currentEnrolments(ctx).where('enrolments.user_id', '=', ctx.user.id).select('enrolments.course_id'))
    .where('deleted_at', 'is', null)
    .orderBy('title')
    .orderBy('id')
    .execute()
  const studying = await onlyAllowed(courses, (course) => rights.viewOwnGradebook(ctx, course))
  const marking = await onlyAllowed(courses, (course) => rights.viewGradebook(ctx, course))
  const ids = studying.map((course) => course.id)
  const [items, categories] = [ids.length === 0 ? [] : await gradebook.listedFor(ctx, ids, ctx.user.id), await categoriesOf(ctx, ids)]

  const totalOf = async ({ id }: Course) => {
    const own = items.filter((item) => item.course_id === id)
    const inside = categories.filter((category) => category.course_id === id)
    // Few courses keep their totals, so only those are asked further.
    const isKept = inside.some((category) => category.parent_id === null && category.hides_partial_total) && !(await gradebook.showsTotals(ctx, id, ctx.user.id))
    return isKept ? { percent: null, markedShare: 0 } : totals(makeTree(inside, own as gradebook.Item[]), gradebook.gradesByItem(own))
  }

  return {
    studying: await Promise.all(
      studying.map(async (course) => {
        const { percent, markedShare } = await totalOf(course)
        return { id: course.id, title: course.title, percent: formatPercent(percent), markedShare: formatPercent(markedShare) }
      }),
    ),
    marking: marking.map(({ id, title, code }) => ({ id, title, code })),
  }
}

const perPage = 10

/** The same report for staff: of one student, or of everybody, a few on a page. asStudent: only what the student sees. */
export async function userReport(ctx: PersonContext, input: { courseId: number; student: number | 'all' | null; group: number | null; asStudent: boolean; page: number }) {
  const course = await markedCourse(ctx, input.courseId)
  const everyone = await gradebook.students(ctx, course, input.group)
  const chosen = input.student === 'all' ? everyone : everyone.filter((one) => one.id === input.student)
  if (typeof input.student === 'number' && chosen.length === 0 && input.group === null) missing()
  const page = Math.min(input.page, Math.max(1, Math.ceil(chosen.length / perPage)))
  const students = await ctx.db
    .selectFrom('users')
    .select(['id', 'avatar_file_id'])
    .where('id', '=', oneOf(chosen.slice((page - 1) * perPage, page * perPage).map((one) => one.id)))
    .execute()
  const pictures = new Map(students.map((one) => [one.id, one.avatar_file_id]))

  const tree = await gradebook.tree(ctx, course.id)
  const marks = await gradebook.gradesFor(ctx, itemsIn(tree), [...pictures.keys()])
  const [shown, categories] = [await gradebook.shown(ctx, course.id), await categoriesOf(ctx, [course.id])]

  const datesOf = await ownDates(ctx, { courseIds: [course.id] }, [...pictures.keys()])

  const reports = []
  for (const { id, name } of chosen.filter((one) => pictures.has(one.id))) {
    const own = marks.get(id) ?? {}
    const seen = input.asStudent ? makeTree(categories, (await gradebook.listedFor(ctx, [course.id], id)) as gradebook.Item[]) : tree
    const isKept = input.asStudent && !(await gradebook.showsTotals(ctx, course.id, id))
    const picture = pictures.get(id) ?? null
    reports.push({
      id,
      name,
      picture: picture === null ? null : files.url({ id: picture }),
      rows: report({
        shown,
        tree: seen,
        marks: own,
        worked: isKept ? null : totals(seen, own),
        reader: { isStaff: !input.asStudent, canOpen: null, dates: (activity) => datesOf(activity, id) },
      }),
    })
  }
  return { everyone: everyone.map(({ id, name }) => ({ id, name })), total: chosen.length, page, perPage, reports }
}

/** Average, lowest and highest grade of every item and of the course. */
export async function summary(ctx: PersonContext, courseId: number, group: number | null) {
  const course = await markedCourse(ctx, courseId)
  const tree = await gradebook.tree(ctx, course.id)
  const items = itemsIn(tree)
  const shown = await gradebook.shown(ctx, course.id)
  const everyone = await gradebook.studentsWhere(ctx, course, 'grades.user_id', group)
  const numbers = await gradebook.statistics(ctx, items, everyone)
  const total = (await gradebook.totalStatistics(ctx, tree, items, everyone))[0]

  return {
    items: items.filter(takesPoints).map((item) => {
      const line = numbers[item.id]
      const type = item.activity && activityTypeOf(item.activity)
      return {
        id: item.id,
        title: gradebook.itemTitle(item),
        activity: type && { icon: type.icon, category: type.category },
        // The average of a scale is no word.
        average: line && item.type === 'scale' ? line.average.toFixed(2) : formatGrade(shown, item, line?.average ?? null),
        lowest: formatGrade(shown, item, line?.lowest ?? null, item.words),
        highest: formatGrade(shown, item, line?.highest ?? null, item.words),
        marks: line?.marks ?? 0,
      }
    }),
    total: {
      average: formatPercent(total?.percent ?? null),
      lowest: formatPercent(total?.lowest ?? null),
      highest: formatPercent(total?.highest ?? null),
      marks: total?.marks ?? 0,
    },
  }
}
