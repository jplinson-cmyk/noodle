import { z } from 'zod'
import { toolForm } from '../../../shared/lti.ts'
import { findActivity } from '../../core/activities.ts'
import type { PersonContext } from '../../core/context.ts'
import { found, missing } from '../../core/errors.ts'
import { person, router } from '../../core/trpc.ts'
import { findCourse } from '../../rights/facts.ts'
import { allow, course as courseRights, activity as rights, site } from '../../rights/index.ts'
import { toolOf, usableIn } from './launch.ts'
import * as tools from './tools.ts'

const id = z.number().int().min(0)
/** courseId null: the tools of the whole site. */
const where = z.object({ courseId: id.nullable() })

const changeCourse = async (ctx: PersonContext, courseId: number) => allow(await courseRights.update(ctx, found(await findCourse(ctx, courseId))))

/** Administrators for the tools of the site, and teachers for those of their course. */
const manage = async (ctx: PersonContext, courseId: number | null) => (courseId === null ? allow(await site.manageSettings(ctx)) : changeCourse(ctx, courseId))

export const ltiRouter = router({
  tools: person.input(where).query(async ({ ctx, input }) => {
    await manage(ctx, input.courseId)
    return tools.list(ctx, input.courseId)
  }),

  /** toolId null: a new one. */
  tool: person.input(where.extend({ toolId: id.nullable() })).query(async ({ ctx, input }) => {
    await manage(ctx, input.courseId)
    return tools.formOf(ctx, input.courseId, input.toolId)
  }),

  saveTool: person.input(where.extend({ toolId: id.nullable(), form: toolForm })).mutation(async ({ ctx, input }) => {
    await manage(ctx, input.courseId)
    await tools.save(ctx, input.courseId, input.toolId, input.form)
  }),

  deleteTool: person.input(where.extend({ toolId: id })).mutation(async ({ ctx, input }) => {
    await manage(ctx, input.courseId)
    await tools.remove(ctx, input.courseId, input.toolId)
  }),

  /** For the form of an activity: the tools it can choose from. */
  choices: person.input(z.object({ courseId: id })).query(async ({ ctx, input }) => {
    await changeCourse(ctx, input.courseId)
    return usableIn(ctx, input.courseId).select(['id', 'name', 'accepts_grades']).orderBy('name').orderBy('id').execute()
  }),

  /** What stands on the page of the activity. tool: null when it may not be used there. */
  view: person.input(z.object({ activityId: id })).query(async ({ ctx, input }) => {
    const activity = await findActivity(ctx, input.activityId)
    if (activity.type !== 'lti') missing()
    allow(await rights.view(ctx, activity))
    const own = await toolOf(ctx, activity)
    return {
      title: activity.title,
      tool: own && { name: own.tool.name, sharesName: own.tool.shares_name, sharesEmail: own.tool.shares_email, container: own.container },
    }
  }),
})
