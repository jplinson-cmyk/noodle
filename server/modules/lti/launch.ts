import type { Selectable } from 'kysely'
import { z } from 'zod'
import { linesOf } from '../../../shared/lti.ts'
import { shorten } from '../../../shared/questions.ts'
import { isWebAddress } from '../../../shared/resources.ts'
import { config } from '../../config.ts'
import type { Activity, Course } from '../../core/activities.ts'
import type { Context, PersonContext } from '../../core/context.ts'
import { decrypt } from '../../core/secret.ts'
import type { User } from '../../core/session.ts'
import { settings } from '../../core/settings.ts'
import type { DB } from '../../db/types.ts'
import { canMark, canTeach } from '../../rights/index.ts'
import { sign } from './keys.ts'
import { type Params, signed } from './oauth1.ts'
import { personId, resultId, seal, unseal } from './seal.ts'

/** The messages that open a tool for one person. A tool only learns the name and e-mail address when it is allowed to. */

export type Tool = Selectable<DB['lti_tools']>
const roles = ['Instructor', 'TeachingAssistant', 'Learner'] as const
type Role = (typeof roles)[number]

/** An activity with the tool it opens, and what the activity says about that. */
export type Placed = { activity: Activity; course: Course; tool: Tool; url: string; custom: Params; container: string }

/** What the browser sends to the tool at once. */
export type Form = { title: string; url: string; fields: Params }

/** This site is one installation, so every tool has the same deployment. */
const DEPLOYMENT = '1'
export const READ = 'https://purl.imsglobal.org/spec/lti-ags/scope/lineitem.readonly'
export const SCORE = 'https://purl.imsglobal.org/spec/lti-ags/scope/score'
const CLAIM = 'https://purl.imsglobal.org/spec/lti/claim/'

/** Tools know this site by it, so it is always the address of the settings, never the one of the request. */
export const at = (path: string): string => config.url.origin + path

/** What an administrator of a tool has to type there. */
export const platform = () => ({
  'Platform ID': at(''),
  'Deployment ID': DEPLOYMENT,
  'Public keyset address': at('/lti/keys'),
  'Authentication request address': at('/lti/auth'),
  'Access token address': at('/lti/token'),
})

/** The tools that activities of this course may open. */
export const usableIn = (ctx: Context, courseId: number) =>
  ctx.db
    .selectFrom('lti_tools')
    .where('lti_tools.deleted_at', 'is', null)
    .where('lti_tools.is_enabled', '=', true)
    .where((e) => e.or([e('lti_tools.course_id', 'is', null), e('lti_tools.course_id', '=', courseId)]))

/** The tool of this activity, or null when it may not be used there any more. */
export async function toolOf(ctx: Context, { id, course_id }: Pick<Activity, 'id' | 'course_id'>) {
  const row = await usableIn(ctx, course_id)
    .innerJoin('lti_activities as own', 'own.lti_tool_id', 'lti_tools.id')
    .selectAll('lti_tools')
    .select(['own.url as own_url', 'own.custom_params as own_params', 'own.container as own_container'])
    .where('own.activity_id', '=', id)
    .executeTakeFirst()
  if (!row) return null
  const { own_url, own_params, own_container, ...tool } = row
  return {
    tool,
    // A changed backup or a moved tool can leave an address that the settings form would refuse.
    url: own_url !== null && staysWith(tool.url, own_url) ? own_url : tool.url,
    // The activity's own values change or extend those of the tool.
    custom: { ...customOf(tool.custom_params), ...customOf(own_params) },
    container: own_container === 'default' ? tool.container : own_container,
  }
}

/** Null when the activity or its course is gone, is of another type, or its tool may not be used there. Asks for no right. */
export async function placed(ctx: Context, activityId: number): Promise<Placed | null> {
  const activity = await ctx.db.selectFrom('activities').selectAll().where('id', '=', activityId).where('type', '=', 'lti').where('deleted_at', 'is', null).executeTakeFirst()
  const course = activity && (await ctx.db.selectFrom('courses').selectAll().where('id', '=', activity.course_id).where('deleted_at', 'is', null).executeTakeFirst())
  const own = course && (await toolOf(ctx, activity))
  return own ? { activity, course, ...own } : null
}

/** The tool's secret signs whatever is opened, so it must stay with the tool's own site and not go there without protection. */
export function staysWith(tool: string, address: string): boolean {
  if (!isWebAddress(address)) return false
  const [site, own] = [new URL(tool), new URL(address)]
  return own.host === site.host && (own.protocol === 'https:' || site.protocol === 'http:')
}

/** The form that starts a tool. LTI 1.1 needs no more. LTI 1.3 starts the tool's own log in, which comes back to /lti/auth. */
export async function start(ctx: PersonContext, to: Placed): Promise<Form> {
  const { activity, course, tool } = to
  const role = await roleIn(ctx, course)
  const url = new URL(to.url).href
  if (tool.version === '1.1') {
    const secret = tool.secret === null ? '' : decrypt(tool.secret)
    return { title: activity.title, url, fields: signed('POST', url, await plain(ctx, to, role), tool.consumer_key ?? '', secret) }
  }
  return {
    title: activity.title,
    url: tool.login_url ?? '',
    fields: {
      iss: at(''),
      target_link_uri: url,
      client_id: tool.client_id,
      lti_deployment_id: DEPLOYMENT,
      // The tool sends this back. It says who is opening what, because the browser may not send our cookie from inside a frame.
      login_hint: seal({ user: ctx.user.id, activity: activity.id, client: tool.client_id, role }, 300),
      lti_message_hint: String(activity.id),
    },
  }
}

/** The role comes along because someone trying out a role does that in a session, and there is none when the tool comes back. */
const hint = z.object({ user: z.number(), activity: z.number(), client: z.string(), role: z.enum(roles) })
export const readHint = (text: string) => unseal(hint, text)

/** The addresses the tool may ask to be answered at. */
export const redirectsOf = ({ redirect_urls }: Tool): string[] => z.array(z.string()).catch([]).parse(redirect_urls)

/** The signed LTI 1.3 message. */
export async function message(ctx: Context, to: Placed, user: User, role: Role, nonce: string): Promise<string> {
  const { activity, course, tool, custom } = to
  const now = Math.floor(Date.now() / 1000)
  const [first, last] = namesOf(user)
  return sign(ctx, {
    iss: at(''),
    aud: tool.client_id,
    sub: personId(tool.id, user.id),
    iat: now,
    exp: now + 300,
    nonce,
    ...(tool.shares_name && { name: user.name, given_name: first, family_name: last }),
    ...(tool.shares_email && { email: user.email }),
    [`${CLAIM}message_type`]: 'LtiResourceLinkRequest',
    [`${CLAIM}version`]: '1.3.0',
    [`${CLAIM}deployment_id`]: DEPLOYMENT,
    [`${CLAIM}target_link_uri`]: new URL(to.url).href,
    [`${CLAIM}resource_link`]: { id: String(activity.id), title: activity.title, description: about(activity) },
    [`${CLAIM}roles`]: [`http://purl.imsglobal.org/vocab/lis/v2/membership#${role}`],
    [`${CLAIM}context`]: { id: String(course.id), label: course.code, title: course.title, type: ['http://purl.imsglobal.org/vocab/lis/v2/course#CourseSection'] },
    [`${CLAIM}launch_presentation`]: { locale: 'en', document_target: targetOf(to), return_url: at(`/activities/${activity.id}`) },
    [`${CLAIM}tool_platform`]: { guid: config.url.hostname, name: await settings.get(ctx, 'site_name'), product_family_code: 'noodle' },
    ...(Object.keys(custom).length > 0 && { [`${CLAIM}custom`]: custom }),
    ...(tool.accepts_grades &&
      tool.public_key && { 'https://purl.imsglobal.org/spec/lti-ags/claim/endpoint': { scope: [READ, SCORE], lineitem: at(`/lti/grades/${activity.id}`) } }),
  })
}

/** The LTI 1.1 message, still without its signature. */
async function plain(ctx: PersonContext, to: Placed, role: Role): Promise<Params> {
  const { activity, course, tool, custom } = to
  const [first, last] = namesOf(ctx.user)
  return {
    lti_message_type: 'basic-lti-launch-request',
    lti_version: 'LTI-1p0',
    resource_link_id: String(activity.id),
    resource_link_title: activity.title,
    resource_link_description: about(activity),
    user_id: personId(tool.id, ctx.user.id),
    roles: role === 'TeachingAssistant' ? 'urn:lti:role:ims/lis/TeachingAssistant' : role,
    context_id: String(course.id),
    context_label: course.code,
    context_title: course.title,
    context_type: 'CourseSection',
    launch_presentation_locale: 'en',
    launch_presentation_document_target: targetOf(to),
    launch_presentation_return_url: at(`/activities/${activity.id}`),
    tool_consumer_info_product_family_code: 'noodle',
    tool_consumer_instance_guid: config.url.hostname,
    tool_consumer_instance_name: await settings.get(ctx, 'site_name'),
    ...(tool.shares_name && { lis_person_name_full: ctx.user.name, lis_person_name_given: first, lis_person_name_family: last }),
    ...(tool.shares_email && { lis_person_contact_email_primary: ctx.user.email }),
    // Only a student's own launch can bring a score back.
    ...(tool.accepts_grades && role === 'Learner' && { lis_outcome_service_url: at('/lti/outcomes'), lis_result_sourcedid: resultId(activity.id, tool.id, ctx.user.id) }),
    ...Object.fromEntries(Object.entries(custom).map(([name, value]) => [`custom_${name.toLowerCase().replace(/[^a-z0-9]/g, '_')}`, value])),
  }
}

/** "name=value" on each line. */
const customOf = (text: string | null): Params =>
  Object.fromEntries(
    linesOf(text ?? '').flatMap((line) => {
      const [, name, value] = /^([^=]*)=(.*)$/.exec(line) ?? []
      return name?.trim() ? [[name.trim(), (value ?? '').trim()]] : []
    }),
  )

const roleIn = async (ctx: PersonContext, course: Course): Promise<Role> =>
  (await canTeach(ctx, course)) ? 'Instructor' : (await canMark(ctx, course)) ? 'TeachingAssistant' : 'Learner'

const targetOf = ({ container }: Placed) => (container === 'embed' ? 'iframe' : 'window')

const about = ({ intro }: Activity): string => shorten((intro ?? '').replace(/<[^>]*>/g, ''), 500)

/** The first word is the given name, and the rest the family name. */
function namesOf({ name }: Pick<User, 'name'>): [string, string] {
  const [first = '', ...rest] = name.split(' ')
  return [first, rest.join(' ')]
}
