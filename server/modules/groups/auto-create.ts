import { type AutoCreateForm, longestName, mostGroups } from '../../../shared/groups.ts'
import type { Course } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import { fieldErrors } from '../../core/errors.ts'
import { createPlanned, inOrder, planGroups } from '../../core/groups.ts'
import { groupingsBy, groupingsOf } from './groupings.ts'
import { alone, same } from './groups.ts'

export const readStart = async (ctx: Context, course: Course) => ({
  course: { id: course.id, code: course.code },
  groupings: (await groupingsOf(ctx, course.id)).map(({ id, name }) => ({ id, name })),
})

/** What would be made, or was made with create. The page sends the same seed for both, so people get the groups of the preview. */
export const autoCreate = (ctx: Context, courseId: number, seed: number, { create, grouping, grouping_name, ...options }: AutoCreateForm) =>
  alone(ctx, courseId, async (ctx, groups) => {
    const groupings = await groupingsOf(ctx, courseId)
    if (grouping === 'new' && groupings.some((one) => same(one.name, grouping_name))) fieldErrors({ grouping_name: 'Another grouping has this name already.' })
    if (typeof grouping === 'number' && !groupings.some((one) => one.id === grouping)) fieldErrors({ grouping: 'Choose a grouping from the list.' })

    const plan = await planGroups(ctx, courseId, options, seed)
    if (plan.every((group) => group.people.length === 0)) fieldErrors({ role: 'There is nobody to put in groups.' })
    if (plan.length > mostGroups) fieldErrors({ count: `That makes more than ${mostGroups} groups.` })
    if (plan.some((group) => group.name.length > longestName)) {
      fieldErrors({ scheme: `This makes names of more than ${longestName} characters. Use a shorter naming scheme.` })
    }
    const names = new Set(plan.map((group) => group.name.toLowerCase()))
    const [used] = inOrder(groups.filter((group) => names.has(group.name.toLowerCase())))
    if (used) fieldErrors({ scheme: `A group named "${used.name}" exists already. Change the naming scheme.` })

    if (create) await createPlanned(ctx, courseId, plan, grouping === 'new' ? (await groupingsBy(ctx, courseId, [grouping_name])).get(grouping_name) : grouping)
    return plan.map(({ name, people }) => ({ name, people: people.map((person) => person.name) }))
  })
