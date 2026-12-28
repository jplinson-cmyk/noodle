import { afterAll, beforeAll, expect, test } from 'vitest'
import { type Make, makers, readColumns } from '../kit/make.ts'
import { type Look, type Program, startProgram, type Visit, type Who } from './kit.ts'

let program: Program
let make: Make
const ids = {} as Record<Who, number>
beforeAll(async () => {
  program = await startProgram()
  make = makers(program.db, await readColumns(program.db))
  for (const { id, email } of await program.db.selectFrom('users').select(['id', 'email']).where('email', 'like', '%@noodle.test').execute()) {
    ids[email.split('@')[0] as Who] = id
  }
}, 180_000)
afterAll(() => program?.stop())

/** For looking at the pages: SHOTS=folder npx vitest run tests/browser/messages.test.ts */
const shots = process.env.SHOTS
const long = { timeout: 90_000 }
const press = ({ page }: Visit, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).click()
const agree = ({ page }: Visit, name: string) => page.getByRole('alertdialog').getByRole('button', { name, exact: true }).click()
const says = ({ page }: Visit, text: string | RegExp) => page.getByText(text).first().waitFor()
const at = ({ page }: Visit, path: RegExp) => page.waitForURL((url) => path.test(url.pathname + url.search))
const box = ({ page }: Visit) => page.getByLabel('Write a message')
const choose = async (visit: Visit, name: string, menu = 'Conversation actions') => {
  await press(visit, menu)
  await visit.page.getByRole('menuitem', { name, exact: true }).click()
}
const look = async (visit: Visit, name: string, refused: string[] = []) => {
  if (shots) await visit.shot(`${shots}/${name}.png`)
  expect([name, await visit.problems()]).toEqual([name, refused])
}
const both: [string, Look, Who][] = [
  ['phone', { width: 390, height: 800, dark: true }, 'student1'],
  ['wide', {}, 'student2'],
]

const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000)
const classmate = (name: string) => make.student({ id: 1 }, { name })
/** A private conversation, the oldest message first: who wrote it, what, and how many hours ago. */
async function talk(me: number, other: number, lines: [mine: boolean, body: string, hours: number][]) {
  const last = lines.at(-1)
  const { id } = await make.conversation({ pair_key: [me, other].sort((a, b) => a - b).join(':'), last_message_at: last ? ago(last[2]) : null })
  for (const user_id of [me, other]) await make.conversationMember({ conversation_id: id, user_id })
  for (const [mine, body, hours] of lines) await make.message({ conversation_id: id, sender_id: mine ? me : other, body, created_at: ago(hours) })
  return id
}

test.each(both)('people talk on the page: %s', long, async (window, size, who) => {
  const [nadia, sam] = [await classmate(`Nadia Noor ${window}`), await classmate(`Sam Silva ${window}`)]
  const lines = Array.from({ length: 58 }, (_, n): [boolean, string, number] => [n % 3 === 0, `Line ${n + 1} about the ring of dust we saw.`, 70 - n])
  const nadias = await talk(ids[who], nadia.id, [
    ...lines,
    [false, 'Do you still have the star map?\nI need it on Friday, and https://example.org/averylongaddresswithoutanyplacetobreakitatall/map', 1],
  ])
  await make.contact({ user_id: sam.id, contact_id: ids[who], accepted_at: null })
  const team = await make.groupOf({ id: 1 }, [{ id: ids[who] }, nadia], { name: `Dark matter project team with a long name ${window}`, messaging: true })

  const visit = await program.open(who, size)
  const { page } = visit
  await visit.go('/messages')
  await page.getByRole('link', { name: /Dark matter/ }).waitFor()
  await page.getByRole('link', { name: /\(you\)/ }).waitFor()
  await look(visit, `list-${window}`)

  // Requests and contacts.
  await press(visit, /^Requests/)
  await at(visit, /view=requests/)
  await page.getByText(`Sam Silva ${window}`).waitFor()
  await look(visit, `requests-${window}`)
  await press(visit, `Accept Sam Silva ${window}`)
  await says(visit, 'Contact added.')
  await press(visit, 'Contacts')
  await page.getByRole('button', { name: `Actions for Sam Silva ${window}` }).waitFor()
  await look(visit, `contacts-${window}`)

  // The first conversation with somebody. Enter sends, Shift and Enter do not.
  await page.getByRole('button', { name: `Sam Silva ${window}`, exact: true }).click()
  await at(visit, /^\/messages\/\d+/)
  await says(visit, 'No messages yet')
  await press(visit, 'Send message')
  await says(visit, 'Write a message.')
  await box(visit).fill('Hello Sam')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('Shall I bring the tripod?')
  await page.keyboard.press('Enter')
  await page.getByRole('log').getByText('Hello Sam').waitFor()
  await says(visit, 'Today')
  await expect.poll(() => box(visit).inputValue()).toBe('')
  await look(visit, `first-message-${window}`)
  if (size.width) await page.getByRole('link', { name: 'Back to all conversations' }).click()

  // A long one opens at its end, and what is older does not move what is being read.
  await press(visit, 'Chats')
  await page.getByRole('link', { name: `Nadia Noor ${window}` }).click()
  await at(visit, new RegExp(`^/messages/${nadias}`))
  const log = page.getByRole('log')
  const left = () => log.evaluate((one) => Math.round(one.scrollHeight - one.clientHeight - one.scrollTop))
  await log.getByText('Do you still have the star map?').waitFor()
  await expect.poll(left).toBeLessThan(3)
  // What is read out loud but not shown must not make the page itself longer.
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThan(1100)
  await look(visit, `conversation-${window}`)
  await says(visit, 'Yesterday')
  await log.evaluate((one) => (one.scrollTop = 0))
  await expect.poll(left).toBeGreaterThan(500)
  const before = await left()
  await press(visit, 'Show older messages')
  await log.getByText('Line 1 about').waitFor({ state: 'attached' })
  expect(await left()).toBe(before)
  await expect.poll(() => page.getByRole('button', { name: 'Show older messages' }).count()).toBe(0)

  await choose(visit, 'Star conversation')
  await choose(visit, 'Mute conversation')
  await press(visit, 'Conversation actions')
  await page.getByRole('menuitem', { name: 'Unstar conversation' }).waitFor()
  await page.getByRole('menuitem', { name: 'Unmute conversation' }).waitFor()
  await look(visit, `menu-${window}`)
  await page.getByRole('menuitem', { name: 'Select messages' }).click()
  await page.getByLabel('Select the message: Line 58 about the ring of dust we saw.').click()
  await look(visit, `select-${window}`)
  await press(visit, 'Delete selected messages')
  await agree(visit, 'Delete selected messages')
  await log.getByText('Line 58 about the ring of dust we saw.', { exact: true }).waitFor({ state: 'detached' })
  await log.getByText('Line 57 about the ring of dust we saw.', { exact: true }).waitFor({ state: 'attached' })
  await choose(visit, 'Delete conversation')
  await agree(visit, 'Delete conversation')
  await at(visit, /^\/messages(\?|$)/)
  await expect.poll(() => page.getByRole('link', { name: `Nadia Noor ${window}` }).count()).toBe(0)

  // Search, which finds people and words, and the group.
  await page.getByLabel('Search people and messages').fill('tripod')
  await page.getByRole('button', { name: /Shall I bring the tripod/ }).waitFor()
  await says(visit, 'Nobody found')
  await look(visit, `search-${window}`)
  await page.getByLabel('Search people and messages').fill('')
  await page.getByRole('link', { name: new RegExp(team.name) }).click()
  await says(visit, '2 people')
  await box(visit).fill('Hello team')
  await press(visit, 'Send message')
  await log.getByText('Hello team').waitFor()
  await look(visit, `group-${window}`)
})

test.each(both)('who cannot be written to, and what helps: %s', long, async (window, size, who) => {
  const kim = await classmate(`Kim Kovac ${window}`)
  await make.userPreference({ user_id: kim.id, name: 'message_privacy', value: '"contacts"' })
  const visit = await program.open(who, size)
  const { page } = visit
  await visit.go(`/messages/with/${kim.id}`)
  await at(visit, /^\/messages\/\d+$/)
  await says(visit, `You cannot write to Kim Kovac ${window} now.`)
  await look(visit, `not-a-contact-${window}`)
  await press(visit, 'Add to contacts')
  await says(visit, 'Contact request sent')
  await choose(visit, 'Block user')
  await agree(visit, 'Block user')
  await says(visit, 'You have blocked this user.')
  await look(visit, `blocked-${window}`)

  // Among the preferences too.
  await visit.go('/preferences/messaging')
  await page.getByLabel('My contacts only').click()
  await page.getByLabel('Use enter to send').click()
  await look(visit, `message-preferences-${window}`)
  await press(visit, 'Save changes')
  await says(visit, 'Changes saved')
  await press(visit, `Unblock Kim Kovac ${window}`)
  await says(visit, 'You have not blocked anyone.')
  await visit.go('/preferences/messaging')
  expect([await page.getByLabel('My contacts only').isChecked(), await page.getByLabel('Use enter to send').isChecked()]).toEqual([true, false])
  await visit.go('/messages?user=nobody')
  await page.getByRole('heading', { level: 1 }).waitFor()
  expect(await visit.problems()).toEqual(['400: /api/messages.write'])
})

test.each(both)('the drawer in the top bar: %s', long, async (window, size, who) => {
  const zoe = await classmate(`Zoe Zimmer ${window}`)
  await talk(ids[who], zoe.id, [[false, 'Shall we meet at the library?', 2]])
  const visit = await program.open(who, size)
  const { page } = visit
  await visit.go('/dashboard')
  const icon = page.getByRole('button', { name: /^Messages/ })
  await expect.poll(() => icon.getAttribute('aria-label')).toMatch(/^Messages, \d+ unread conversations?$/)
  await icon.click()
  const drawer = page.getByRole('region', { name: 'Messages' })
  await drawer.getByRole('link', { name: `Zoe Zimmer ${window}` }).waitFor()
  await look(visit, `drawer-list-${window}`)
  const unread = async () => Number(/\d+/.exec((await icon.getAttribute('aria-label')) ?? '')?.[0] ?? 0)
  const before = await unread()
  await drawer.getByRole('link', { name: `Zoe Zimmer ${window}` }).click()
  await drawer.getByText('Shall we meet at the library?').waitFor()
  await expect.poll(unread).toBe(before - 1)
  await box(visit).fill('Yes, at')
  await look(visit, `drawer-conversation-${window}`)

  // What is half written waits. Beside a wide page the drawer stays, on a phone it makes room for the page.
  if (size.width) {
    await page.keyboard.press('Escape')
    await drawer.waitFor({ state: 'detached' })
    await expect.poll(() => icon.evaluate((one) => one === document.activeElement)).toBe(true)
    await page.getByRole('link', { name: 'Writing for Study' }).first().click()
    await at(visit, /^\/courses\/\d+/)
    await icon.click()
  } else {
    await page.locator('main').getByRole('link', { name: 'Writing for Study' }).first().click()
    await at(visit, /^\/courses\/\d+/)
  }
  await expect.poll(() => box(visit).inputValue()).toBe('Yes, at')
  await drawer.getByRole('link', { name: 'Open the full page' }).click()
  await at(visit, /^\/messages\/\d+$/)
  await drawer.waitFor({ state: 'detached' })
  await expect.poll(() => box(visit).inputValue()).toBe('Yes, at')
  await box(visit).fill('Yes, at four')
  await press(visit, 'Send message')
  await page.getByRole('log').getByText('Yes, at four').waitFor()
  expect(await visit.problems()).toEqual([])
})

test.each(both)('the bell, all notices and what somebody wants to hear: %s', long, async (window, size, who) => {
  await program.db.deleteFrom('notifications').where('notifiable_id', '=', ids[who]).execute()
  const add = (n: number, more: { read?: boolean; title?: string } = {}) =>
    make.notification({
      notifiable_id: ids[who],
      data: JSON.stringify({ title: more.title ?? `Your mark for "Lab ${n}" is ready`, body: 'Writing for Study', url: '/calendar' }),
      created_at: ago(n * 5),
      read_at: more.read ? new Date() : null,
    })
  for (let n = 2; n <= 23; n++) await add(n, { read: n > 4 })
  await add(1, { title: 'New announcement: the evening session starts an hour later because of the clouds, so bring something warm' })

  const visit = await program.open(who, size)
  const { page } = visit
  await visit.go('/dashboard')
  const bell = page.getByRole('button', { name: /^Notifications/ })
  await expect.poll(() => bell.getAttribute('aria-label')).toBe('Notifications, 4 unread')
  await bell.click()
  const popup = page.getByRole('dialog', { name: 'Notifications' })
  await popup.getByText('Lab 10').waitFor()
  expect(await popup.getByRole('listitem').count()).toBe(10)
  await look(visit, `bell-${window}`)
  await popup.getByRole('button', { name: /New announcement/ }).click()
  await at(visit, /^\/calendar/)
  await expect.poll(() => bell.getAttribute('aria-label')).toBe('Notifications, 3 unread')

  await bell.click()
  await popup.getByRole('link', { name: 'See all' }).click()
  await at(visit, /^\/notifications$/)
  await says(visit, 'Your mark for "Lab 2" is ready')
  await look(visit, `notifications-${window}`)
  await press(visit, 'Mark as read: Your mark for "Lab 2" is ready')
  await expect.poll(() => bell.getAttribute('aria-label')).toBe('Notifications, 2 unread')
  await page.getByLabel('Show', { exact: true }).selectOption('Unread')
  await at(visit, /filter=unread/)
  await page.getByText('Lab 2"').waitFor({ state: 'detached' })
  await press(visit, 'Remove: Your mark for "Lab 3" is ready')
  await page.getByText('Lab 3"').waitFor({ state: 'detached' })
  await press(visit, 'Mark all as read')
  await says(visit, 'Nothing unread')
  await look(visit, `nothing-unread-${window}`)
  await page.getByLabel('Show', { exact: true }).selectOption('All')
  await page
    .getByRole('link', { name: 'Next' })
    .or(page.getByRole('button', { name: 'Next' }))
    .first()
    .click()
  await at(visit, /page=2/)
  await says(visit, 'Lab 23')
  expect(await visit.problems()).toEqual([])

  await page.getByRole('link', { name: 'Notification preferences' }).click()
  await at(visit, /^\/preferences\/notifications$/)
  const web = page.getByRole('switch', { name: 'Web: Course announcements' })
  const mail = page.getByRole('switch', { name: 'Email: Course announcements' })
  await web.click()
  await says(visit, 'Changes saved')
  await look(visit, `notification-preferences-${window}`)
  await page.getByRole('switch', { name: 'Allow email' }).click()
  await expect.poll(() => mail.isDisabled()).toBe(true)
  expect(await web.isDisabled()).toBe(false)
  await visit.go('/preferences/notifications')
  expect([await web.isChecked(), await page.getByRole('switch', { name: 'Allow email' }).isChecked()]).toEqual([false, false])
  await page.getByRole('switch', { name: 'Disable notifications' }).click()
  await expect.poll(() => web.isDisabled()).toBe(true)
  expect(await page.getByText('Work handed in by students').count()).toBe(0)
  expect(await visit.problems()).toEqual([])
})

test('the next conversation starts fresh: at its end, nothing ticked, its newest 50', long, async () => {
  const [ida, jon] = [await classmate('Ida Iversen'), await classmate('Jon Jansen')]
  const lines = (name: string) => Array.from({ length: 120 }, (_, n): [boolean, string, number] => [false, `${name} ${n + 1}`, 200 - n])
  await talk(ids.student5, ida.id, lines('Ida'))
  await talk(ids.student5, jon.id, lines('Jon'))
  const visit = await program.open('student5', {})
  const { page } = visit
  await visit.go('/messages')
  await page.getByRole('link', { name: /Ida Iversen/ }).click()
  const log = page.getByRole('log')
  await log.getByText('Ida 120', { exact: true }).waitFor()
  await press(visit, 'Show older messages')
  await log.getByText('Ida 21', { exact: true }).waitFor({ state: 'attached' })
  await log.evaluate((one) => (one.scrollTop = 0))
  await choose(visit, 'Select messages')
  await page.getByRole('link', { name: /Jon Jansen/ }).click()
  await log.getByText('Jon 120', { exact: true }).waitFor()
  await expect.poll(() => log.evaluate((one) => Math.round(one.scrollHeight - one.clientHeight - one.scrollTop))).toBeLessThan(3)
  expect([await log.getByText(/^Jon \d+$/).count(), await page.getByRole('button', { name: 'Delete selected messages' }).count()]).toEqual([50, 0])
  expect(await visit.problems()).toEqual([])
})

test('a conversation of others and messages that are turned off are not there', long, async () => {
  const mine = await talk(ids.student3, ids.student4, [[true, 'Between us', 1]])
  const visit = await program.open('admin', {})
  const { page } = visit
  await page.clock.install()
  await visit.go(`/messages/${mine}`)
  await page.getByRole('heading', { level: 1 }).waitFor()
  expect(await page.getByText('Between us').count()).toBe(0)
  if (shots) await visit.shot(`${shots}/not-found.png`)
  // It stays like that: a page that asks again and again would come and go.
  const again = page.waitForRequest(/messages\.conversation/, { timeout: 2000 }).then(
    () => true,
    () => false,
  )
  await page.clock.fastForward(11_000)
  expect(await again).toBe(false)

  await program.db.insertInto('settings').values({ key: 'messaging_enabled', value: 'false' }).execute()
  await visit.go('/messages')
  await page.getByRole('heading', { level: 1 }).waitFor()
  expect(await page.getByRole('button', { name: /^Messages/ }).count()).toBe(0)
  await page.getByRole('button', { name: /^Notifications/ }).waitFor()
})
