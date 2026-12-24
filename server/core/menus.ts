import type { MenuItem } from '../../shared/start.ts'
import type { CourseRow } from '../rights/facts.ts'
import { site } from '../rights/index.ts'
import type { PersonContext } from './context.ts'
import { type AdminItem, type Item, modules } from './module.ts'

/** What the modules put into the menus, as far as this person may see it. */

const filled = ({ label, url, order, also }: Item & { more?: boolean }, id?: number): MenuItem => {
  const fill = (path: string) => (id === undefined ? path : path.replaceAll(':course', String(id)))
  return { label, url: fill(url), order, ...(also && { also: also.map(fill) }) }
}
const inOrder = <One extends { order: number }>(items: One[]): One[] => items.sort((one, other) => one.order - other.order)

/** Under the name of the person. */
export const personMenu = (): MenuItem[] =>
  inOrder(
    modules()
      .flatMap((module) => module.menus?.person ?? [])
      .map((item) => filled(item)),
  )

/** The row of links of a course. */
export async function courseMenu(ctx: PersonContext, course: CourseRow): Promise<MenuItem[]> {
  const items = modules().flatMap((module) => module.menus?.course ?? [])
  const answers = await Promise.all(items.map((item) => item.can(ctx, course)))
  return inOrder(items.filter((_, i) => answers[i] === 'yes').map((item) => ({ ...filled(item, course.id), ...(item.more && { more: true }) })))
}

/** The page "Reports" of a course. */
export async function courseReports(ctx: PersonContext, course: CourseRow): Promise<MenuItem[]> {
  const items = modules().flatMap((module) => module.menus?.courseReports ?? [])
  const answers = await Promise.all(items.map((item) => item.can(ctx, course)))
  return inOrder(items.filter((_, i) => answers[i] === 'yes').map((item) => filled(item, course.id)))
}

/** The pages of Site administration, each with its tab and group. */
export async function adminMenu(ctx: PersonContext): Promise<Pick<AdminItem, 'tab' | 'group' | 'label' | 'url' | 'order'>[]> {
  const items = modules().flatMap((module) => module.menus?.admin ?? [])
  const answers = await Promise.all(items.map((item) => (item.can ?? site.manageSettings)(ctx)))
  return inOrder(items.filter((_, i) => answers[i] === 'yes').map(({ tab, group, label, url, order }) => ({ tab, group, label, url, order })))
}
