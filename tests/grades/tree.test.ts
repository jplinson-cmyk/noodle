import { expect, test } from 'vitest'
import {
  type Aggregation,
  categoryOptions,
  formatGrade,
  formatPercent,
  formatTotal,
  LETTERS,
  letterFor,
  makeTree,
  NEW_ROOT,
  round,
  type Shown,
  type TreeCategory,
  type TreeGrade,
  type TreeItem,
  totals,
  treeRows,
  weights,
} from '../../shared/grades.ts'

/* The sums. Expected numbers are worked out by hand in the comments, and are those of Noodle 1. */

type Row = [max: number, mark: number | null, more?: Partial<TreeItem>]
const item = (id: number, max_points: number, more: Partial<TreeItem> = {}): TreeItem => ({
  ...{ id, category_id: null, position: id, type: 'value', min_points: 0, max_points, weight: null, extra_credit: false },
  ...more,
})
const root = (more: Partial<TreeCategory> = {}): TreeCategory => ({ ...NEW_ROOT, id: 1, ...more })
const grade = (points: number | null, excluded = false): TreeGrade => ({ points, excluded })

/** One student's marks. The items get the numbers 1, 2, 3... */
function sums(rows: Row[], categories: TreeCategory[] = [], excluded: number[] = []) {
  const tree = makeTree(
    categories,
    rows.map(([max, , more], index) => item(index + 1, max, more)),
  )
  return totals(tree, Object.fromEntries(rows.map(([, mark], index) => [index + 1, grade(mark, excluded.includes(index + 1))])))
}

test.each<[Aggregation, number]>([
  ['weighted_mean', 65], // (2 × 80 + 50 + 50) / 4
  ['simple_weighted', 65], // (100 × 80 + 20 × 50 + 80 × 50) / 200
  ['mean', 60],
  ['median', 50],
  ['lowest', 50],
  ['highest', 80],
  ['mode', 50],
])('%s of 80%% of 100, 50%% of 20 and 50%% of 80, the first with weight 2, is %d', (aggregation, percent) => {
  const rows: Row[] = [
    [100, 80, { weight: 2 }],
    [20, 10, { weight: 1 }],
    [80, 40, { weight: 1 }],
  ]
  expect(sums(rows, [root({ aggregation })]).percent).toBeCloseTo(percent, 3)
})

test('natural shares what typed weights leave, by maximum', () => {
  // Without weights: 130 of 200 points.
  const rows = (weight: number | null): Row[] => [
    [100, 80, { weight }],
    [20, 10],
    [80, 40],
  ]
  expect(sums(rows(null)).percent).toBeCloseTo(65, 3)
  // 60% typed. The other 40% is shared 20 : 80, so 8% and 32%. 0.6 × 80 + 0.4 × 50 = 68.
  expect(sums(rows(60)).percent).toBeCloseTo(68, 3)
  const tree = makeTree([], [item(1, 100, { weight: 60 }), item(2, 20), item(3, 80)])
  expect(weights(tree)['item-2']).toBeCloseTo(8, 3)
})

test('empty grades are left out, or count as zero', () => {
  const rows: Row[] = [
    [100, 80],
    [100, null],
  ]
  expect(sums(rows).percent).toBeCloseTo(80, 3)
  expect(sums(rows).markedShare).toBeCloseTo(50, 3)
  expect(sums(rows, [root({ exclude_empty: false })]).percent).toBeCloseTo(40, 3)
})

test('drop the lowest and keep the highest always leave one grade', () => {
  const rows: Row[] = [
    [10, 2],
    [10, 6],
    [10, 8],
  ]
  const mean = (more: Partial<TreeCategory>) => sums(rows, [root({ aggregation: 'mean', ...more })]).percent
  expect(mean({ drop_lowest: 1 })).toBeCloseTo(70, 3)
  expect(mean({ drop_lowest: 9 })).toBeCloseTo(80, 3)
  expect(mean({ keep_highest: 2 })).toBeCloseTo(70, 3)
})

test('extra credit adds on top, but never past the maximum', () => {
  const rows = (exam: number, bonus: number): Row[] => [
    [100, exam],
    [10, bonus, { extra_credit: true }],
  ]
  expect(sums(rows(80, 5)).percent).toBeCloseTo(85, 3)
  expect(sums(rows(100, 10)).percent).toBeCloseTo(100, 3)
})

test('excluded grades and items for text do not count', () => {
  const rows: Row[] = [
    [100, 80],
    [100, 20],
    [100, null, { type: 'text' }],
  ]
  expect(sums(rows).percent).toBeCloseTo(50, 3)
  expect(sums(rows, [], [2]).percent).toBeCloseTo(80, 3)
})

test('categories have their own total, and the shares add up', () => {
  // Homework: the mean of 50% and 100% = 75%. Course: 0.4 × 75 + 0.6 × 90 = 84.
  const homework = root({ id: 2, parent_id: 1, position: 1, aggregation: 'mean', weight: 40 })
  const { percent, categories, shares } = sums(
    [
      [10, 5, { category_id: 2 }],
      [20, 20, { category_id: 2 }],
      [100, 90, { weight: 60 }],
    ],
    [root(), homework],
  )
  expect(percent).toBeCloseTo(84, 3)
  expect(categories[2]?.percent).toBeCloseTo(75, 3)
  expect(Object.values(shares).reduce((sum, one) => sum + one, 0)).toBeCloseTo(100, 3)
  expect(shares[1]).toBeCloseTo(20, 3)
})

test('a minimum shifts the range of a mark and of a total', () => {
  // Natural still adds up the points: 5 of the 20 steps, and 60 of 80, is 65 of 100.
  const rows: Row[] = [
    [10, -5, { min_points: -10 }],
    [80, 60],
  ]
  const near = (total: Record<string, number>) => Object.fromEntries(Object.entries(total).map(([name, value]) => [name, expect.closeTo(value, 3)]))
  expect(sums(rows).categories[0]).toEqual(near({ percent: 65, points: 55, min: -10, max: 90 }))
  expect(sums(rows, [root({ aggregation: 'mean', min_points: 1, max_points: 6 })]).categories[0]).toEqual(near({ percent: 50, points: 3.5, min: 1, max: 6 }))
})

test('a course without any mark has no total', () => {
  expect(sums([]).percent).toBeNull()
  expect(sums([[100, null]])).toMatchObject({ percent: null, markedShare: 0 })
})

test('a mark of zero counts, and weight zero does not', () => {
  const rows: Row[] = [
    [100, 0],
    [100, 100, { weight: 0 }],
  ]
  expect(sums(rows)).toMatchObject({ percent: 0, markedShare: 100 })
})

test('rows come in the order of the page, and a category cannot go inside itself', () => {
  const category = (id: number, parent_id: number, position: number) => ({ ...root({ id, parent_id, position }), name: `C${id}` })
  const tree = makeTree([{ ...root(), name: null }, category(2, 1, 2), category(3, 2, 1)], [item(7, 10, { position: 1 }), item(8, 10, { category_id: 3 })])
  expect(treeRows(tree).map(({ kind, node, depth }) => `${depth} ${kind} ${node.id}`)).toEqual([
    '0 item 7',
    '0 category 2',
    '1 category 3',
    '2 item 8',
    '2 total 3',
    '1 total 2',
    '0 total 1',
  ])
  expect(categoryOptions(tree)).toEqual([
    { id: 2, name: 'C2' },
    { id: 3, name: '– C3' },
  ])
  expect(categoryOptions(tree, 2)).toEqual([])
})

test('grades are shown as points, percentages, letters and words', () => {
  const shown: Shown = { display: 'real', decimals: 2, letters: LETTERS }
  const exam = { ...item(1, 40), display: null, decimals: null }
  expect(formatGrade(shown, exam, 35.5)).toBe('35.50')
  expect(formatGrade(shown, exam, 35.5, null, 'percent_letter')).toBe('88.75% (B+)')
  expect(formatGrade(shown, { ...exam, display: 'letter_real', decimals: 0 }, 35.5)).toBe('B+ (36)')
  expect(formatGrade(shown, exam, null)).toBe('–')
  expect(formatGrade(shown, { ...exam, type: 'scale', min_points: 1, max_points: 3 }, 2, ['Not yet', 'Good', 'Very good'], 'real_percent')).toBe('Good (50.00%)')
  expect(formatTotal(shown, exam, { points: 3.5, min: 1, max: 6 }, 'real_percent')).toBe('3.50 (50.00%)')
  expect(formatTotal(shown, exam, null)).toBe('–')
  expect([formatPercent(null), formatPercent(78)]).toEqual(['–', '78.00%'])
  // What is shown as 90.00% is an A-, not a B+.
  expect([letterFor(LETTERS, 89.995), letterFor(LETTERS, 89.99), letterFor([], 50)]).toEqual(['A-', 'B+', '–'])
})

test('halves are rounded away from zero, also those a computer cannot write down', () => {
  expect([1.005, 2.675, 1.255, -1.005, 0.285, 1234.565, 5.055].map((value) => round(value, 2))).toEqual([1.01, 2.68, 1.26, -1.01, 0.29, 1234.57, 5.06])
  expect([round(2.5), round(-2.5), round(1250, -2), round(0.1 + 0.2, 1)]).toEqual([3, -3, 1300, 0.3])
})
