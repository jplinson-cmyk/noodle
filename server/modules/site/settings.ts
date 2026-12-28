import { z } from 'zod'
import { upload } from '../../../shared/files.ts'
import { describe, type SettingField, schemaOf, settingsPages } from '../../../shared/settings-pages.ts'
import { config } from '../../config.ts'
import { activityTypes } from '../../core/activities.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, missing } from '../../core/errors.ts'
import { defaults, type Settings, settings } from '../../core/settings.ts'
import { type SiteImage, siteImages } from '../../core/site-images.ts'
import { time } from '../../core/time.ts'
import { options as categoryOptions } from '../courses/categories.ts'
import { cut, perPage } from './logs.ts'

/** The settings pages: what their forms show, and saving them. Callers ask for the right first. */

const pages = settingsPages(config.maxUploadMb)
type Fields = [keyof Settings, SettingField][]
const fieldsOf = (page: string): Fields => (Object.hasOwn(pages, page) ? (Object.entries(pages[page]?.fields ?? {}) as Fields) : missing())
const allFields = new Map(Object.keys(pages).flatMap(fieldsOf))
const isImage = (key: string): key is SiteImage => allFields.get(key as keyof Settings)?.type === 'image'

/** The values as the form wants them, the start values in words, the addresses of the pictures and the categories if a field needs them. */
export async function settingsForm(ctx: PersonContext, page: string) {
  const values: Record<string, unknown> = {}
  const pictures: Record<string, string | null> = {}
  const fields = fieldsOf(page)
  for (const [key, { type }] of fields) {
    const value = await settings.get(ctx, key)
    if (isImage(key)) pictures[key] = await siteImages.url(ctx, key)
    values[key] = type === 'image' ? null : type === 'datetime' && value ? await time.forInput(ctx, new Date(value as string)) : value
  }
  // The start value can be above what this server takes, and that must not stop somebody from saving the other fields.
  if ('max_upload_mb' in values) values.max_upload_mb = Math.min(values.max_upload_mb as number, config.maxUploadMb)
  const categories = fields.some(([, field]) => field.options === 'categories') ? await categoryOptions(ctx) : []
  const starts = Object.fromEntries(fields.map(([key, field]) => [key, describe(field, defaults[key])]))
  return { values, starts, pictures, categories, serverMb: config.maxUploadMb }
}

/** Saves the fields of this page that were sent: a search shows only some of them. Everything else that was sent is left alone. */
export async function saveSettings(ctx: PersonContext, page: string, sent: Record<string, unknown>): Promise<void> {
  const fields = fieldsOf(page).filter(([key]) => Object.hasOwn(sent, key))
  const { data: values, error } = schemaOf(Object.fromEntries(fields)).safeParse(sent)
  if (error) fieldErrors(Object.fromEntries(error.issues.toReversed().map((issue) => [issue.path.join('.'), issue.message])))

  await inTransaction(ctx, async (ctx) => {
    if ('maintenance_announce_at' in values) {
      values.maintenance_announce_at = (await time.toUtc(ctx, values.maintenance_announce_at as string | null, 'maintenance_announce_at'))?.toISOString() ?? null
    }
    const category = values.course_default_category
    if (category && !(await categoryOptions(ctx)).some((option) => option.value === category)) fieldErrors({ course_default_category: 'Choose a category.' })
    await settings.change(ctx, values as Partial<Settings>)
    for (const [key] of fields) {
      const picture = isImage(key) && upload.nullable().catch(null).parse(sent[key])
      if (picture) await siteImages.store(ctx, key as SiteImage, picture)
    }
  })
}

export const removePicture = (ctx: Context, key: string): Promise<void> => (isImage(key) ? siteImages.remove(ctx, key) : missing())

/** These two have a page of their own instead of a field. */
const others: Record<string, string> = { disabled_activity_types: 'Activity types that are off', theme: 'Theme' }
const change = z.object({ key: z.string(), old: z.unknown(), new: z.unknown() }).catch({ key: '', old: null, new: null })

/** Every change of a setting with its old and new value in words, the newest first. */
export async function settingChanges(ctx: PersonContext, page: number) {
  const query = ctx.db.selectFrom('audit_events').where('audit_events.name', '=', 'settings.changed')
  const [{ total }, events] = await Promise.all([
    query.select((e) => e.fn.countAll<number>().as('total')).executeTakeFirstOrThrow(),
    query
      .leftJoin('users', 'users.id', 'audit_events.user_id')
      .select(['audit_events.id', 'audit_events.created_at as at', 'audit_events.data', 'users.name as who'])
      .orderBy('audit_events.created_at', 'desc')
      .orderBy('audit_events.id', 'desc')
      .limit(perPage)
      .offset((page - 1) * perPage)
      .execute(),
  ])
  const changes = events.map((event) => ({ ...event, ...change.parse(event.data) }))
  // The names of a list are looked up once, not for every row.
  const wantsCategories = changes.some(({ key }) => allFields.get(key as keyof Settings)?.options === 'categories')
  const categories = wantsCategories ? Object.fromEntries((await categoryOptions(ctx)).map(({ value, label }) => [value, label])) : {}

  const types = Object.fromEntries([...activityTypes().values()].map(({ key, label }) => [key, label]))
  const words = async (key: string, value: unknown) => {
    if (key === 'disabled_activity_types') return describe({ type: 'select', options: types }, value)
    const field = allFields.get(key as keyof Settings)
    if (field?.type === 'datetime' && typeof value === 'string') return time.show(ctx, new Date(value))
    return cut(describe(field && { ...field, ...(field.options === 'categories' && { options: categories }) }, value))
  }
  const rows = await Promise.all(
    changes.map(async ({ id, at, who, key, old, new: now }) => ({
      id,
      at,
      who: who ?? 'System',
      setting: allFields.get(key as keyof Settings)?.label ?? others[key] ?? key,
      old: await words(key, old),
      now: await words(key, now),
    })),
  )
  return { rows, total: Number(total), perPage }
}
