/** How grades add up and how they are shown. Used by the server and the browser, so no database here. */

/** How a category turns the marks inside it into one total. */
export const AGGREGATIONS = {
  natural: {
    label: 'Natural',
    help: 'Adds up the points. Bigger maximums count more, unless you set a weight yourself.',
    usesWeights: true,
    allowsExtraCredit: true,
  },
  weighted_mean: {
    label: 'Weighted mean of grades',
    help: 'Averages the percentages, using the weight you give each item.',
    usesWeights: true,
    allowsExtraCredit: false,
  },
  simple_weighted: {
    label: 'Simple weighted mean of grades',
    help: 'Averages the percentages, using each maximum grade as the weight.',
    usesWeights: false,
    allowsExtraCredit: true,
  },
  mean: {
    label: 'Mean of grades',
    help: 'Averages the percentages. Every item counts the same.',
    usesWeights: false,
    allowsExtraCredit: false,
  },
  median: {
    label: 'Median of grades',
    help: 'Takes the middle percentage.',
    usesWeights: false,
    allowsExtraCredit: false,
  },
  lowest: {
    label: 'Lowest grade',
    help: 'Takes the lowest percentage.',
    usesWeights: false,
    allowsExtraCredit: false,
  },
  highest: {
    label: 'Highest grade',
    help: 'Takes the highest percentage.',
    usesWeights: false,
    allowsExtraCredit: false,
  },
  mode: {
    label: 'Mode of grades',
    help: 'Takes the percentage that comes up most often.',
    usesWeights: false,
    allowsExtraCredit: false,
  },
} as const

export type Aggregation = keyof typeof AGGREGATIONS

export const DISPLAYS = {
  real: 'Points',
  percent: 'Percentage',
  letter: 'Letter',
  real_percent: 'Points (percentage)',
  real_letter: 'Points (letter)',
  percent_real: 'Percentage (points)',
  percent_letter: 'Percentage (letter)',
  letter_real: 'Letter (points)',
  letter_percent: 'Letter (percentage)',
} as const

export type Display = keyof typeof DISPLAYS

/** Points for a scale are the place in the scale. Text takes feedback only. */
export const ITEM_TYPES = ['value', 'scale', 'text', 'none'] as const

export type Letter = { letter: string; lower_percent: number }

/** Used until an administrator or a teacher sets other letters. */
export const LETTERS: Letter[] = [
  { letter: 'A', lower_percent: 93 },
  { letter: 'A-', lower_percent: 90 },
  { letter: 'B+', lower_percent: 87 },
  { letter: 'B', lower_percent: 83 },
  { letter: 'B-', lower_percent: 80 },
  { letter: 'C+', lower_percent: 77 },
  { letter: 'C', lower_percent: 73 },
  { letter: 'C-', lower_percent: 70 },
  { letter: 'D+', lower_percent: 67 },
  { letter: 'D', lower_percent: 60 },
  { letter: 'F', lower_percent: 0 },
]

/** The columns of grade_items that the sums need. */
export type TreeItem = {
  id: number
  category_id: number | null
  position: number
  type: string
  min_points: number
  max_points: number
  weight: number | null
  extra_credit: boolean
}

/** The columns of grade_categories that the sums need. */
export type TreeCategory = {
  id: number
  parent_id: number | null
  position: number
  aggregation: string
  exclude_empty: boolean
  drop_lowest: number
  keep_highest: number
  min_points: number
  max_points: number
  weight: number | null
  extra_credit: boolean
}

/** The course total of a course where nobody changed its settings. It has no row yet, so its id is 0. */
export const NEW_ROOT = {
  id: 0,
  parent_id: null,
  name: null,
  position: 0,
  aggregation: 'natural',
  exclude_empty: true,
  drop_lowest: 0,
  keep_highest: 0,
  min_points: 0,
  max_points: 100,
  pass_points: null,
  weight: null,
  extra_credit: false,
  is_visible: true,
  hidden_until: null,
  locked: false,
  hides_partial_total: false,
  display: null,
  decimals: null,
}

export type TreeNode<I, C> = { kind: 'category'; node: C } | { kind: 'item'; node: I }
export type TreeRow<I, C> = (TreeNode<I, C> | { kind: 'total'; node: C }) & { depth: number }

/** The categories and items of one course. Nothing about the sums is stored. */
export type Tree<I extends TreeItem = TreeItem, C extends TreeCategory = TreeCategory> = {
  /** The course total. */
  root: C
  /** What is in each category, in order. 0 is the course total. */
  inside: Record<number, TreeNode<I, C>[]>
}

/** A mark as the sums need it. */
export type TreeGrade = { points: number | null; excluded: boolean }

export type CategoryTotal = { percent: number | null; points: number | null; min: number; max: number }

export type Totals = {
  percent: number | null
  markedShare: number
  /** By category id, the course total under 0. */
  categories: Record<number, CategoryTotal>
  /** By item id: the percentage of the course total that each marked item makes up. */
  shares: Record<number, number>
}

export const takesPoints = (item: { type: string }) => item.type === 'value' || item.type === 'scale'

export function makeTree<I extends TreeItem, C extends TreeCategory>(categories: C[], items: I[]): Tree<I, C> {
  const root = categories.find((one) => one.parent_id === null) ?? (NEW_ROOT as unknown as C)
  const inside: Tree<I, C>['inside'] = {}
  const add = (parent: number | null, one: TreeNode<I, C>) => {
    const key = parent === root.id ? 0 : (parent ?? 0)
    inside[key] ??= []
    inside[key].push(one)
  }

  for (const node of categories) {
    if (node.parent_id !== null) add(node.parent_id, { kind: 'category', node })
  }
  for (const node of items) add(node.category_id, { kind: 'item', node })

  for (const nodes of Object.values(inside)) {
    nodes.sort((a, b) => a.node.position - b.node.position || a.kind.localeCompare(b.kind) || a.node.id - b.node.id)
  }

  return { root, inside }
}

export function children<I extends TreeItem, C extends TreeCategory>(tree: Tree<I, C>, category?: C | null) {
  return tree.inside[!category || category.id === tree.root.id ? 0 : category.id] ?? []
}

/** Depth first: a category, what is inside it, then its total. The course total comes last. */
export function treeRows<I extends TreeItem, C extends TreeCategory>(tree: Tree<I, C>, category?: C | null, depth = 0): TreeRow<I, C>[] {
  return [
    ...children(tree, category).flatMap((one): TreeRow<I, C>[] => [{ ...one, depth }, ...(one.kind === 'category' ? treeRows(tree, one.node, depth + 1) : [])]),
    { kind: 'total', node: category ?? tree.root, depth },
  ]
}

/** Categories something may be put in, with a dash for each level. A category cannot go inside itself. */
export function categoryOptions<I extends TreeItem, C extends TreeCategory & { name: string | null }>(
  tree: Tree<I, C>,
  exceptId?: number | null,
  inside?: C,
  depth = 0,
): { id: number; name: string }[] {
  return children(tree, inside).flatMap((one) =>
    one.kind === 'category' && one.node.id !== exceptId
      ? [{ id: one.node.id, name: '– '.repeat(depth) + (one.node.name ?? '') }, ...categoryOptions(tree, exceptId, one.node, depth + 1)]
      : [],
  )
}

/**
 * One student's totals. Every way of adding up is written as "how much does each child count", so a total is always the
 * weighted average of its children, and each item's part in the course total follows from it.
 *
 * @param grades by item id
 */
export function totals(tree: Tree, grades: Record<number, TreeGrade | null | undefined>): Totals {
  const course = work(tree, tree.root, grades)

  return {
    percent: course?.categories[0]?.percent ?? null,
    markedShare: 100 * (course?.marked ?? 0),
    categories: course?.categories ?? {},
    shares: mapValues(course?.leaves ?? {}, (share) => 100 * share),
  }
}

/** How much each child counts inside its category, as a percentage, whoever has a mark. Keyed "item-1" or "category-1". */
export function weights(tree: Tree): Record<string, number> {
  return work(tree, tree.root, {})?.weights ?? {}
}

type Inside = {
  mark: number | null
  /** Points on offer, and those on offer in what is marked so far. */
  full: number
  seen: number
  floor: number
  marked: number
  leaves: Record<number, number>
}
type Worked = Inside & { weights: Record<string, number>; categories: Record<number, CategoryTotal> }
type Child = Inside & { key: string; set: number | null; weight: number }

const sum = (numbers: number[]) => numbers.reduce((all, one) => all + one, 0)
const mapValues = (from: Record<number, number>, change: (value: number) => number): Record<number, number> =>
  Object.fromEntries(Object.entries(from).map(([key, value]) => [key, change(value)]))

/** Null when nothing inside counts. */
function work(tree: Tree, category: TreeCategory, grades: Record<number, TreeGrade | null | undefined>): Worked | null {
  const method = category.aggregation as Aggregation
  const natural = method === 'natural'
  const below: Worked['categories'] = {}
  const weights: Worked['weights'] = {}
  let regular: Child[] = []
  const extra: Child[] = []

  for (const { kind, node } of children(tree, category)) {
    let inside: Inside

    if (kind === 'category') {
      const worked = work(tree, node, grades)
      if (!worked) continue
      Object.assign(below, worked.categories)
      Object.assign(weights, worked.weights)
      inside = worked
    } else {
      const grade = grades[node.id]
      if (!takesPoints(node) || grade?.excluded) continue
      const floor = node.min_points
      const range = node.max_points - floor
      const mark = grade?.points == null ? null : (grade.points - floor) / range
      inside = { mark, full: range, seen: range, floor, marked: mark === null ? 0 : 1, leaves: { [node.id]: 1 } }
    }

    const into = node.extra_credit && AGGREGATIONS[method].allowsExtraCredit ? extra : regular
    into.push({ ...inside, key: `${kind}-${node.id}`, set: node.weight, weight: 0 })
  }

  regular = weigh(method, regular).filter((child) => child.weight > 0)
  if (regular.length === 0) return null

  const all = sum(regular.map((child) => child.weight))
  const full = sum(regular.map((child) => child.full))
  const own = (child: Child) => (natural ? child.set : null)

  for (const child of regular) weights[child.key] = (100 * child.weight) / all
  for (const child of extra) weights[child.key] = own(child) ?? (100 * child.full) / full

  const counted = keep(category, regular)
  const points = sum(counted.map((child) => child.seen))
  const leaves: Inside['leaves'] = {}
  let mark: number | null = null

  if (counted.length > 0) {
    mark = 0
    for (const child of counted) {
      mark += child.weight * child.mark
      Object.assign(
        leaves,
        mapValues(child.leaves, (share) => share * child.weight),
      )
    }
    for (const child of extra) {
      if (child.mark === null) continue
      const set = own(child)
      const share = set !== null ? set / 100 : child.seen / points
      mark += share * child.mark
      Object.assign(
        leaves,
        mapValues(child.leaves, (part) => part * share),
      )
    }
    mark = Math.min(1, mark)
  }

  const floor = natural ? sum((mark === null ? regular : counted).map((child) => child.floor)) : category.min_points
  const seen = !natural ? category.max_points - floor : mark === null ? full : points

  below[category.id === tree.root.id ? 0 : category.id] = {
    percent: mark === null ? null : 100 * mark,
    points: mark === null ? null : floor + mark * seen,
    min: floor,
    max: floor + seen,
  }

  return {
    mark,
    full: natural ? full : seen,
    seen,
    floor,
    marked: sum(regular.map((child) => child.weight * child.marked)) / all,
    leaves,
    weights,
    categories: below,
  }
}

/** What each child counts for, before looking at who has a mark. */
function weigh(method: Aggregation, all: Child[]): Child[] {
  // Natural: the weights typed by a person are percentages, and the rest is shared by maximum.
  const left = Math.max(0, 100 - sum(all.map((child) => child.set ?? 0)))
  const shared = sum(all.map((child) => (child.set === null ? child.full : 0)))

  return all.map((child) => ({
    ...child,
    weight: method === 'natural' ? (child.set ?? (left * child.full) / shared) : method === 'weighted_mean' ? (child.set ?? 1) : method === 'simple_weighted' ? child.full : 1,
  }))
}

/** The children that make up this student's total, with weights that add up to 1. */
function keep(category: TreeCategory, all: Child[]): (Child & { mark: number })[] {
  let kept = (category.exclude_empty ? all.filter((child) => child.mark !== null) : all).map((child) => ({ ...child, mark: child.mark ?? 0 })).sort((a, b) => a.mark - b.mark)
  if (kept.length === 0) return []

  // At least one mark always stays, so a total never disappears because of these two settings.
  kept = kept.slice(Math.min(category.drop_lowest, kept.length - 1))
  if (category.keep_highest > 0) kept = kept.slice(-category.keep_highest)

  const count = kept.length

  switch (category.aggregation) {
    case 'natural':
      // A category that is only partly marked counts for the points that were on offer so far.
      kept = kept.map((child) => (child.set === null ? { ...child, weight: child.weight * (child.seen / child.full) } : child))
      break
    case 'lowest':
      kept = kept.slice(0, 1)
      break
    case 'highest':
      kept = kept.slice(-1)
      break
    case 'median': {
      const middle = Math.floor((count - 1) / 2)
      kept = kept.slice(middle, middle + (count % 2 ? 1 : 2))
      break
    }
    case 'mode': {
      const same = [...Map.groupBy(kept, (child) => round(child.mark, 4)).values()]
      const most = Math.max(...same.map((group) => group.length))
      kept = same.findLast((group) => group.length === most) ?? kept
      break
    }
  }

  const weight = sum(kept.map((child) => child.weight))
  return kept.map((child) => ({ ...child, weight: child.weight / weight }))
}

/**
 * Halves go away from zero, after the last digit that a computer cannot know is taken off. So 1.005 gives 1.01, as people
 * expect, and every mark is the same as in Noodle 1.
 */
export function round(value: number, places = 0): number {
  if (!Number.isFinite(value) || value === 0) return value

  const whole = (number: number) => (number >= 0 ? Math.floor(number + 0.5) : Math.ceil(number - 0.5))
  const shift = (number: number, by: number) => (by >= 0 ? number * Number(`1e${by}`) : number / Number(`1e${-by}`))
  const known = 14 - Math.floor(Math.log10(Math.abs(value)))
  const near = known > places && known - 15 < places
  const moved = near ? shift(whole(shift(value, known)), places - known) : shift(value, places)

  return !near && Math.abs(moved) >= 1e15 ? value : shift(whole(moved), -places)
}

const fixed = (value: number, decimals: number) => round(value, decimals).toFixed(decimals)

/** What a course uses where an item or category says nothing. */
export type Shown = { display: Display; decimals: number; letters: Letter[] }

type ShownAs = { display: string | null; decimals: number | null }

/** @param words of the item's scale */
export function formatGrade(
  shown: Shown,
  item: ShownAs & { type: string; min_points: number; max_points: number },
  points: number | null,
  words?: string[] | null,
  display?: string | null,
): string {
  if (points === null) return '–'
  const word = item.type === 'scale' ? words?.[Math.trunc(points) - 1] : null
  return show(shown, item, points, item.min_points, item.max_points, display, word)
}

/** @param total from totals() */
export function formatTotal(shown: Shown, category: ShownAs, total: Omit<CategoryTotal, 'percent'> | null | undefined, display?: string | null): string {
  return total?.points == null ? '–' : show(shown, category, total.points, total.min, total.max, display)
}

export const formatPercent = (value: number | null) => (value === null ? '–' : `${fixed(value, 2)}%`)

export function letterFor(letters: Letter[], percent: number): string {
  return letters.find((one) => round(percent, 2) >= one.lower_percent)?.letter ?? '–'
}

function show(shown: Shown, as: ShownAs, points: number, min: number, max: number, display?: string | null, word?: string | null): string {
  const decimals = as.decimals ?? shown.decimals
  const percent = (100 * (points - min)) / (max - min)
  const [first, second] = (display ?? as.display ?? shown.display).split('_').map((part) => {
    if (part === 'percent') return `${fixed(percent, decimals)}%`
    if (part === 'letter') return letterFor(shown.letters, percent)
    return word ?? fixed(points, decimals)
  })

  return second === undefined ? (first ?? '') : `${first} (${second})`
}
