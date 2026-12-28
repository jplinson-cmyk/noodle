import { randomBytes } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { type Container, linesOf, notATool, type ToolForm, type Version } from '../../../shared/lti.ts'
import { config } from '../../config.ts'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, found } from '../../core/errors.ts'
import { encrypt } from '../../core/secret.ts'
import { isAdmin } from '../../rights/index.ts'
import { isPublicKey } from './keys.ts'
import { platform, redirectsOf, type Tool } from './launch.ts'

/** The tools of the whole site (courseId null) or those of one course. Callers ask for the right to manage them first. */

const blank: ToolForm = {
  name: '',
  description: '',
  url: '',
  version: '1.3',
  consumer_key: '',
  secret: '',
  login_url: '',
  redirects: '',
  public_key: '',
  custom_params: '',
  container: 'embed',
  shares_name: false,
  shares_email: false,
  accepts_grades: false,
  is_enabled: true,
}

/** Only the tools managed on this page: a teacher does not touch those of the site. */
const ownTools = (ctx: Context, courseId: number | null) => ctx.db.selectFrom('lti_tools').where('deleted_at', 'is', null).where('course_id', 'is not distinct from', courseId)

const findTool = async (ctx: Context, courseId: number | null, id: number): Promise<Tool> =>
  found(await ownTools(ctx, courseId).selectAll().where('id', '=', id).executeTakeFirst())

export async function list(ctx: Context, courseId: number | null) {
  const [tools, shared] = await Promise.all([
    ownTools(ctx, courseId)
      .select(['id', 'name', 'url', 'description', 'version', 'is_enabled', 'client_id'])
      .select(({ selectFrom }) =>
        selectFrom('lti_activities')
          .innerJoin('activities', 'activities.id', 'lti_activities.activity_id')
          .select(({ fn }) => fn.countAll<number>().as('uses'))
          .whereRef('lti_tool_id', '=', 'lti_tools.id')
          .where('activities.deleted_at', 'is', null)
          .$asScalar()
          .$notNull()
          .as('uses'),
      )
      .orderBy('name')
      .orderBy('id')
      .execute(),
    courseId === null ? [] : ownTools(ctx, null).select(['id', 'name']).where('is_enabled', '=', true).orderBy('name').orderBy('id').execute(),
  ])
  return { tools, shared, platform: platform() }
}

/** toolId null: the empty form of a new one. The secret stays here. */
export async function formOf(ctx: PersonContext, courseId: number | null, toolId: number | null) {
  const maySharePeople = isAdmin(ctx.user)
  if (toolId === null) return { form: blank, hasSecret: false, maySharePeople }
  const tool = await findTool(ctx, courseId, toolId)
  const form: ToolForm = {
    name: tool.name,
    description: tool.description ?? '',
    url: tool.url,
    version: tool.version as Version,
    consumer_key: tool.consumer_key ?? '',
    secret: '',
    login_url: tool.login_url ?? '',
    redirects: redirectsOf(tool).join('\n'),
    public_key: tool.public_key ?? '',
    custom_params: tool.custom_params ?? '',
    container: tool.container as Container,
    shares_name: tool.shares_name,
    shares_email: tool.shares_email,
    accepts_grades: tool.accepts_grades,
    is_enabled: tool.is_enabled,
  }
  return { form, hasSecret: tool.secret !== null, maySharePeople }
}

export async function save(ctx: PersonContext, courseId: number | null, toolId: number | null, form: ToolForm): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    const tool = toolId === null ? null : found(await ownTools(ctx, courseId).selectAll().where('id', '=', toolId).forUpdate().executeTakeFirst())
    await check(ctx, tool, form)

    // What belongs to the other version is not on the screen, so it stays as it was.
    const redirect_urls = linesOf(form.redirects)
    const way = form.version === '1.1' ? { consumer_key: form.consumer_key } : { login_url: form.login_url }
    // A teacher alone cannot send the names and addresses of students to another site. What an administrator allowed holds for the tool
    // they looked at, so not for another address and not for a restored one, which comes switched off.
    const looked = { url: form.url, version: form.version, ...way, ...(form.version === '1.3' && { redirect_urls }) }
    const isSame = tool?.is_enabled === true && Object.entries(looked).every(([name, value]) => isDeepStrictEqual(tool[name as keyof Tool], value))
    const shares = isAdmin(ctx.user) ? form : isSame && tool ? tool : { shares_name: false, shares_email: false }

    const row = {
      name: form.name,
      description: form.description || null,
      url: form.url,
      version: form.version,
      ...way,
      ...(form.version === '1.3' && { redirect_urls: JSON.stringify(redirect_urls) }),
      ...(form.version === '1.3' && form.accepts_grades && { public_key: form.public_key }),
      ...(form.version === '1.1' && form.secret.trim() && { secret: encrypt(form.secret) }),
      custom_params: form.custom_params || null,
      container: form.container,
      shares_name: shares.shares_name,
      shares_email: shares.shares_email,
      accepts_grades: form.accepts_grades,
      is_enabled: form.is_enabled,
      updated_at: new Date(),
    }
    const { id } = tool
      ? await ctx.db.updateTable('lti_tools').set(row).where('id', '=', tool.id).returning('id').executeTakeFirstOrThrow()
      : await ctx.db
          .insertInto('lti_tools')
          .values({ ...row, course_id: courseId, client_id: randomBytes(12).toString('hex'), created_at: row.updated_at })
          .returning('id')
          .executeTakeFirstOrThrow()
    const { name, url, shares_name, shares_email } = row
    await audit(ctx, tool ? 'lti_tool.changed' : 'lti_tool.added', { subject: ['lti_tool', id], courseId, data: { name, url, shares_name, shares_email } })
  })
}

/** What only the server can say about the form. */
async function check(ctx: Context, tool: Tool | null, form: ToolForm): Promise<void> {
  const errors: Partial<Record<keyof ToolForm, string>> = {}
  // Inside our own frame, a page of this site could act for whoever looks at it.
  const isOurs = (address: string) => new URL(address).hostname === config.url.hostname
  const ours = 'A tool cannot be a page of this site.'

  if (isOurs(form.url)) errors.url = ours
  if (form.version === '1.1') {
    if (form.secret.trim() === '' && !tool?.secret) errors.secret = 'Enter the secret that the tool gives you.'
  } else {
    if (isOurs(form.login_url)) errors.login_url = ours
    const own = linesOf(form.redirects).find(isOurs)
    if (own !== undefined) errors.redirects = notATool(own)
    if (form.accepts_grades && !isPublicKey(form.public_key)) errors.public_key = 'Paste an RSA public key of at least 2048 bits, with its first and last line.'
  }

  if (tool?.accepts_grades && !form.accepts_grades) {
    const waiting = await ctx.db
      .selectFrom('activities')
      .innerJoin('lti_activities', 'lti_activities.activity_id', 'activities.id')
      .select('activities.id')
      .where('lti_tool_id', '=', tool.id)
      .where('deleted_at', 'is', null)
      .where('completion_rule', 'in', ['graded', 'passed'])
      .limit(1)
      .executeTakeFirst()
    if (waiting) errors.accepts_grades = 'Activities with this tool are complete when a student passes. Change that first.'
  }

  if (Object.keys(errors).length > 0) fieldErrors(errors)
}

/** Activities that use it stay, and say that it is not available. */
export async function remove(ctx: Context, courseId: number | null, id: number): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    const tool = await findTool(ctx, courseId, id)
    const now = new Date()
    await ctx.db.updateTable('lti_tools').set({ deleted_at: now, updated_at: now }).where('id', '=', tool.id).execute()
    await audit(ctx, 'lti_tool.deleted', { subject: ['lti_tool', tool.id], courseId, data: { name: tool.name } })
  })
}
