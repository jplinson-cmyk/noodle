import { audit } from './audit.ts'
import { type Context, inTransaction, once } from './context.ts'

export type MenuLink = { label: string; url: string; new_tab: boolean }
export type FrontItem = 'summary' | 'courses' | 'categories' | 'search'

/** Settings of the site that an administrator can change. Passwords and keys are never here: they stay in .env. */
export type Settings = typeof defaults

/** Every setting with its value on a new site. Names, help and rules are in settings-pages.ts. */
export const defaults = {
  site_name: 'Noodle',
  timezone: 'UTC',
  registration_open: false,
  support_email: null as string | null,
  max_upload_mb: 20,

  site_short_name: null as string | null,
  front_summary: null as string | null,
  front_items_guest: ['summary', 'courses'] as FrontItem[],
  front_items_user: [] as FrontItem[],
  front_category_depth: 1,
  front_courses_per_page: 12,
  force_login: false,

  force_timezone: false,
  default_country: null as string | null,
  default_city: null as string | null,

  password_min_length: 12,
  password_require_mixed: true,
  password_check_breached: true,
  lockout_attempts: 5,
  lockout_minutes: 15,
  session_timeout_minutes: 120,
  two_factor_policy: 'optional' as 'optional' | 'staff' | 'everyone',
  post_edit_minutes: 30,

  allowed_email_domains: null as string | null,
  denied_email_domains: null as string | null,
  registration_notice: null as string | null,
  login_instructions: null as string | null,

  completion_enabled: true,
  linear_navigation: true,
  messaging_enabled: true,
  my_courses_enabled: true,
  students_see_participants: true,
  allow_guest_access: false,
  default_email_notifications: true,
  disabled_activity_types: [] as string[],

  course_default_category: null as number | null,
  course_default_published: false,
  course_default_show_grades: true,
  course_default_end_after_days: null as number | null,
  course_default_completion: true,
  backup_auto: false,
  backup_keep: 3,

  grades_decimal_places: 2,
  grades_show_percent: false,
  grades_hide_until_release: true,

  /** The id of an installed theme. */
  theme: null as string | null,
  brand_colour: null as string | null,
  /** The four pictures hold a path in the storage; see site-images.ts. */
  logo: null as string | null,
  logo_compact: null as string | null,
  favicon: null as string | null,
  login_background: null as string | null,
  default_home: 'dashboard' as 'dashboard' | 'courses' | 'site',
  custom_menu: [] as MenuLink[],
  colour_modes: true,
  welcome_message: null as string | null,

  mail_from_name: null as string | null,
  mail_reply_to: null as string | null,
  maintenance_mode: false,
  maintenance_message: null as string | null,
  /** An ISO time in UTC. */
  maintenance_announce_at: null as string | null,
  /** Page views and log ins only; 0 keeps them. */
  audit_retention_days: 180,
  privacy_contact_email: null as string | null,
}

const memo = 'settings'
const read = (ctx: Context) =>
  once(ctx, memo, async () => {
    const rows = await ctx.db.selectFrom('settings').select(['key', 'value']).execute()
    return Object.fromEntries(rows.map((row) => [row.key, JSON.parse(row.value ?? 'null')])) as Partial<Settings>
  })

export const settings = {
  /** All of them are read in one query for each request. */
  async get<Key extends keyof Settings>(ctx: Context, key: Key): Promise<Settings[Key]> {
    const saved = await read(ctx)
    return key in saved ? (saved[key] as Settings[Key]) : defaults[key]
  },

  async all(ctx: Context): Promise<Settings> {
    return { ...defaults, ...(await read(ctx)) }
  },

  /** True once an administrator has saved a value of their own. */
  async stored(ctx: Context, key: keyof Settings): Promise<boolean> {
    return key in (await read(ctx))
  },

  /** Saves what is different, with old and new in the log. Checks nothing: see settings-pages.ts. Gives the names of what changed. */
  async change(ctx: Context, values: Partial<Settings>): Promise<(keyof Settings)[]> {
    return inTransaction(ctx, async (ctx) => {
      const changed: (keyof Settings)[] = []
      for (const [name, value] of Object.entries(values)) {
        const key = name as keyof Settings
        if (!(key in defaults)) throw new Error(`There is no setting ${key}.`)
        const old = await settings.get(ctx, key)
        const same = JSON.stringify(old) === JSON.stringify(value)
        // Saving a value that is the default is a choice too: the password rules count only once they are saved.
        if (same && (await settings.stored(ctx, key))) continue

        const text = JSON.stringify(value)
        await ctx.db
          .insertInto('settings')
          .values({ key, value: text })
          .onConflict((row) => row.column('key').doUpdateSet({ value: text, updated_at: new Date() }))
          .execute()
        ctx.memo.delete(memo)
        if (same) continue
        await audit(ctx, 'settings.changed', { data: { key, old, new: value } })
        changed.push(key)
      }
      return changed
    })
  },
}
