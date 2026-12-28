import type { Context } from '../../core/context.ts'
import { defineModule } from '../../core/module.ts'
import { course as rights } from '../../rights/index.ts'
import { groupsRouter } from './router.ts'

/** Without the groups that nobody but a teacher may know about. */
const ownData = async (ctx: Context, userId: number) => ({
  groups: await ctx.db
    .selectFrom('group_members')
    .innerJoin('groups', 'groups.id', 'group_members.group_id')
    .innerJoin('courses', 'courses.id', 'groups.course_id')
    .select(['courses.title as course', 'groups.name as group', 'group_members.added_at as since'])
    .where('group_members.user_id', '=', userId)
    .where('groups.visibility', '!=', 'none')
    .orderBy('group_members.id')
    .execute(),
})

// The tables of the groups are in the backup of a course with the module of the courses, and erasing an account takes it out of its groups.
export const groups = defineModule({
  name: 'groups',
  router: groupsRouter,
  menus: {
    course: [{ label: 'Groups', url: '/courses/:course/groups', order: 110, more: true, also: ['/courses/:course/groupings'], can: rights.viewGroups }],
  },
  ownData,
})
