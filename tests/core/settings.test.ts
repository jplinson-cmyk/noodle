import { beforeEach, describe, expect, it } from 'vitest'
import { audit } from '../../server/core/audit.ts'
import { pruneAudit } from '../../server/core/own.ts'
import { preferences } from '../../server/core/preferences.ts'
import { defaults, settings } from '../../server/core/settings.ts'
import { contains, slug } from '../../server/core/text.ts'
import { time } from '../../server/core/time.ts'
import { contrast, describe as inWords, schemaOf, searchSettings, settingsPages } from '../../shared/settings-pages.ts'
import { type Kit, makeKit } from '../kit/index.ts'

let t: Kit
beforeEach(async () => {
  t = await makeKit()
})
const log = () => t.db.selectFrom('audit_events').selectAll().orderBy('id').execute()

describe('settings', () => {
  it('start with their defaults and keep what an administrator saves', async () => {
    expect(await settings.get(t.ctx, 'site_name')).toBe('Noodle')
    expect(await settings.stored(t.ctx, 'site_name')).toBe(false)
    expect(await settings.change(t.ctx, { site_name: 'Our school', max_upload_mb: 20, front_items_user: ['search'] })).toEqual(['site_name', 'front_items_user'])
    expect(await settings.all(t.ctx)).toEqual({ ...defaults, site_name: 'Our school', front_items_user: ['search'] })
    // The default is a choice too once it was saved, but nothing changed.
    expect(await settings.stored(t.ctx, 'max_upload_mb')).toBe(true)
    expect((await log()).map((row) => [row.name, row.data])).toEqual([
      ['settings.changed', { key: 'site_name', old: 'Noodle', new: 'Our school' }],
      ['settings.changed', { key: 'front_items_user', old: [], new: ['search'] }],
    ])
    expect(await settings.change(t.ctx, { site_name: 'Our school' })).toEqual([])
    await expect(settings.change(t.ctx, { nonsense: 1 } as never)).rejects.toThrow('no setting')
  })

  it('have a page with rules for each of them', () => {
    const pages = settingsPages(100)
    const known = Object.values(pages).flatMap((page) => Object.keys(page.fields))
    expect(new Set(known).size).toBe(known.length)
    // These have a page of their own.
    expect(
      Object.keys(defaults)
        .filter((key) => !known.includes(key))
        .sort(),
    ).toEqual(['disabled_activity_types', 'theme'])
    for (const { fields } of Object.values(pages)) {
      const own = Object.fromEntries(Object.entries(fields).flatMap(([key, field]) => (field.type === 'image' ? [] : [[key, defaults[key as keyof typeof defaults]]])))
      expect(schemaOf(fields).parse(own)).toEqual(own)
    }
  })

  it('refuse what does not fit', () => {
    const pages = settingsPages(100)
    const wrong = (page: string, key: string, value: unknown) => {
      const field = pages[page]?.fields[key as 'site_name']
      return field?.schema.safeParse(value).error?.issues[0]?.message ?? null
    }
    expect(wrong('site', 'site_name', '  ')).toBe('Fill in a name.')
    expect(wrong('site', 'max_upload_mb', '101')).toBe('Give a whole number from 1 to 100.')
    expect(wrong('site', 'max_upload_mb', '')).toBe('Give a whole number from 1 to 100.')
    expect(wrong('site', 'support_email', '')).toBeNull()
    expect(wrong('site', 'support_email', 'nobody')).toBe('This is not an email address.')
    expect(wrong('location', 'timezone', 'Mars/Base')).toBe('Choose a time zone.')
    expect(wrong('theme', 'brand_colour', '#ffff00')).toBe('This colour is too light to read. Choose a darker one.')
    expect(wrong('theme', 'brand_colour', '#0f6cbf')).toBeNull()
    for (const url of ['javascript:alert(1)', '//evil.example', '/\\evil.example', 'http://a b'])
      expect(wrong('navigation', 'custom_menu', [{ label: 'x', url, new_tab: false }])).toContain('Use a full web address')
    expect(wrong('navigation', 'custom_menu', [{ label: 'Library', url: '/courses/3', new_tab: true }])).toBeNull()
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21)
    expect(pages['front-page']?.fields.front_items_guest?.schema.parse(['search', '', 'search'])).toEqual(['search'])
  })

  it('can be found and told in words', () => {
    const pages = settingsPages(100)
    expect(searchSettings(pages, 'maintenance MODE')).toEqual({ maintenance: ['maintenance_mode'] })
    expect(searchSettings(pages, ' ')).toEqual({})
    expect(inWords(pages['front-page']?.fields.front_items_guest, ['summary', 'search'])).toBe('Front page summary, Course search')
    expect(inWords(undefined, true)).toBe('Yes')
    expect(inWords(undefined, [])).toBe('Empty')
    expect(inWords({ type: 'menu' }, [{ label: 'Library', url: '/x', new_tab: false }])).toBe('Library')
  })
})

describe('the log', () => {
  it('keeps the address for log ins only, and lets old views go', async () => {
    const user = await t.make.user()
    const ctx = { ...t.ctx, ip: '192.0.2.7' }
    await audit(ctx, 'user.login', { userId: user.id })
    await audit(ctx, 'grade.updated', { userId: user.id, subject: ['user', user.id], data: { new: 5 } })
    expect((await log()).map((row) => [row.name, row.ip_address, row.subject_type, row.data])).toEqual([
      ['user.login', '192.0.2.7', null, null],
      ['grade.updated', null, 'user', { new: 5 }],
    ])

    await t.db
      .updateTable('audit_events')
      .set({ created_at: new Date(Date.now() - 200 * 24 * 3600 * 1000) })
      .execute()
    await settings.change(t.ctx, { audit_retention_days: 0 })
    await pruneAudit(t.ctx)
    expect(await log()).toHaveLength(3)
    await settings.change(t.ctx, { audit_retention_days: 180 })
    await pruneAudit(t.ctx)
    expect((await log()).map((row) => row.name)).not.toContain('user.login')
    expect((await log()).map((row) => row.name)).toContain('grade.updated')
  })
})

describe('time', () => {
  it('is typed and shown in the zone of the person', async () => {
    const user = await t.make.user({ timezone: 'America/New_York' })
    const at = await time.toUtc(t.ctx, '2026-07-01T09:00', 'due_at', user)
    expect(at.toISOString()).toBe('2026-07-01T13:00:00.000Z')
    expect(await time.forInput(t.ctx, at, user)).toBe('2026-07-01T09:00')
    expect(await time.show(t.ctx, at, user)).toContain('1 Jul 2026, 09:00')
    expect((await time.toUtc(t.ctx, '2026-07-01', 'day', user)).toISOString()).toBe('2026-07-01T04:00:00.000Z')
    // 02:30 does not exist on this night.
    expect((await time.toUtc(t.ctx, '2026-03-08T02:30', 'day', user)).toISOString()).toBe('2026-03-08T07:30:00.000Z')
    expect(await time.toUtc(t.ctx, '', 'day', user)).toBeNull()
    for (const wrong of ['2026-02-30', '2026-13-01T10:00', 'tomorrow', '0000-01-01']) {
      await expect(time.toUtc(t.ctx, wrong, 'due_at', user)).rejects.toMatchObject({ cause: { fields: { due_at: 'This is not a date.' } } })
    }
    await settings.change(t.ctx, { timezone: 'Asia/Manila', force_timezone: true })
    expect(await time.zoneOf(t.ctx, user)).toBe('Asia/Manila')
    await preferences.set(t.ctx, user.id, 'calendar.time_format', '12')
    expect(await time.show(t.ctx, at, user)).toMatch(/1 Jul 2026, 9:00.pm/i)
  })
})

it('finds text with signs that mean something to PostgreSQL', async () => {
  await t.make.course({ title: '100% sure_thing!' })
  await t.make.course({ title: '100 sureXthing' })
  const found = async (text: string) => (await t.db.selectFrom('courses').select('id').where(contains('title', text)).execute()).length
  expect(await found('100%')).toBe(1)
  expect(await found('SURE_')).toBe(1)
  expect(await found('!')).toBe(1)
  expect(await found('sure')).toBe(2)
  expect(slug('Term 1: Énglish / b')).toBe('term-1-english-b')
})
