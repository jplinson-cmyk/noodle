import { afterAll, beforeAll, expect, test } from 'vitest'
import { type Given, type Make, makers, readColumns } from '../kit/make.ts'
import { type Look, type Program, startProgram, type Visit, type Who } from './kit.ts'

let program: Program
let make: Make
let section: { id: number; course_id: number }
const ids = {} as Record<Who, number>
/** For looking at the pages: SHOTS=folder npx vitest run tests/browser/forums.test.ts */
const shots = process.env.SHOTS
const home = (id: number) => `/activities/${id}`

beforeAll(async () => {
  program = await startProgram()
  make = makers(program.db, await readColumns(program.db))
  const forum = await program.db.selectFrom('activities').select(['section_id', 'course_id']).where('type', '=', 'forum').executeTakeFirstOrThrow()
  section = { id: forum.section_id, course_id: forum.course_id }
  for (const { id, email } of await program.db.selectFrom('users').select(['id', 'email']).where('email', 'like', '%@noodle.test').execute()) {
    ids[email.split('@')[0] as Who] = id
  }
}, 180_000)
afterAll(() => program?.stop())

const long = { timeout: 90_000 }
const press = ({ page }: Visit, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).click()
const agree = ({ page }: Visit, name: string) => page.getByRole('alertdialog').getByRole('button', { name, exact: true }).click()
const says = ({ page }: Visit, text: string | RegExp) => page.getByText(text).first().waitFor()
const at = ({ page }: Visit, path: RegExp) => page.waitForURL((url) => path.test(url.pathname + url.search + url.hash))
/** One of the lines in the menu behind the three dots. */
const choose = async (visit: Visit, menu: string, name: string) => {
  await press(visit, menu)
  await visit.page.getByRole('menuitem', { name, exact: true }).click()
}
const look = async (visit: Visit, name: string) => {
  if (shots) await visit.shot(`${shots}/${name}.png`)
  expect(await visit.problems()).toEqual([])
}
const both: [string, Look][] = [
  ['phone', { width: 390, height: 800, dark: true }],
  ['wide', {}],
]

const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000)
const forum = async (title: string, settings: Partial<Given<'forums'>> = {}) => (await make.forum({ section_id: section.id, title }, settings)).id
const post = async (discussion_id: number, who: Who, body: string, given: Partial<Given<'posts'>> = {}) =>
  (await make.post({ discussion_id, user_id: ids[who], body, word_count: body.split(' ').length, created_at: ago(5), ...given })).id
const discussion = async (activity_id: number, who: Who, title: string, body: string, given: Partial<Given<'discussions'>> = {}) => {
  const { id } = await make.discussion({ activity_id, user_id: ids[who], title, created_at: ago(6), last_post_at: ago(5), ...given })
  return { id, opening: await post(id, who, body, { created_at: ago(6) }) }
}

test.each(both)('the list of a forum: %s', long, async (name, window) => {
  const id = await forum(`Reef talk ${name}`)
  const other = `Spare forum ${name}`
  await forum(other)
  const fish = await discussion(id, 'teacher', 'Which fish did you see today?', 'Tell us.', { is_pinned: true })
  await post(fish.id, 'student3', 'A clownfish.', { parent_id: fish.opening })
  await discussion(id, 'student2', 'Is the water too warm?', 'It felt warm.', { last_post_at: ago(1) })
  await discussion(id, 'teacher', 'Next week', 'Bring your mask.', { display_from: ago(-48), is_locked: true })
  const visit = await program.open('teacher', window)
  const { page } = visit
  await visit.go(home(id))
  await says(visit, 'Hidden from students now')
  await look(visit, `list-${name}`)

  const titles = () => page.locator('tbody a[href^="/discussions/"]:not([href*="#"])').allTextContents()
  expect(await titles()).toEqual(['Which fish did you see today?', 'Is the water too warm?', 'Next week'])
  await page.getByRole('button', { name: 'Star Next week' }).click()
  await page.getByRole('button', { name: 'Star Next week', pressed: true }).waitFor()
  await expect.poll(titles).toEqual(['Which fish did you see today?', 'Next week', 'Is the water too warm?'])
  await press(visit, 'Discussion')
  await at(visit, /sort=title/)
  await page.getByLabel('Search forum').fill('water')
  await press(visit, 'Search')
  await at(visit, /^\/activities\/\d+\/search\?search=water$/)
  await page.goBack()
  await page.getByLabel('Subscribe to forum').click()
  await says(visit, 'You will be told about new posts in this forum.')

  const warm = 'Actions for Is the water too warm?'
  await press(visit, warm)
  await page.getByRole('menu').waitFor()
  await look(visit, `list-menu-${name}`)
  await page.getByRole('menuitem', { name: 'Lock this discussion' }).click()
  await choose(visit, warm, 'Unlock this discussion')
  await choose(visit, warm, 'Move this discussion')
  await page.getByRole('dialog').getByRole('button', { name: 'Move' }).click()
  await says(visit, 'Choose a forum.')
  await look(visit, `list-move-${name}`)
  await page.getByLabel('Move to').selectOption(other)
  await page.getByRole('dialog').getByRole('button', { name: 'Move' }).click()
  await says(visit, 'Discussion moved.')
  await expect.poll(async () => (await titles()).length).toBe(2)
  await choose(visit, 'Actions for Next week', 'Delete discussion')
  await agree(visit, 'Delete discussion')
  await says(visit, 'Discussion removed.')
  await expect.poll(titles).toEqual(['Which fish did you see today?'])
  expect(await visit.problems()).toEqual([])
})

test.each(both)('a student starts a discussion, answers and changes it: %s', long, async (name, window) => {
  const id = await forum(`Questions ${name}`, { show_word_count: true, max_attachments: 2, max_attachment_kb: 10, warn_threshold: 1, block_threshold: 20, block_period_days: 1 })
  const visit = await program.open('student1', window)
  const { page } = visit
  await visit.go(`/activities/${id}/discussions/create`)
  await press(visit, 'Post to forum')
  await says(visit, 'Enter a subject.')
  await says(visit, 'Write a message.')
  const file = page.locator('input[type=file]')
  await file.setInputFiles({ name: 'photo.txt', mimeType: 'text/plain', buffer: Buffer.alloc(11_000, 'reef ') })
  await says(visit, 'photo.txt is larger than 10 KB.')
  await look(visit, `create-${name}`)
  await page.getByLabel('Subject').fill('Do corals sleep?')
  await page.getByRole('textbox', { name: 'Message' }).fill('I saw them **closed** at noon.')
  await file.setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Closed at noon.') })
  await says(visit, 'notes.txt')
  await press(visit, 'Post to forum')
  await at(visit, /^\/discussions\/\d+$/)
  await page.getByRole('heading', { name: 'Do corals sleep?', level: 2 }).waitFor()
  await says(visit, '6 words')

  await press(visit, 'Reply')
  await expect.poll(() => page.getByLabel('Your reply').evaluate((field) => field === document.activeElement)).toBe(true)
  await press(visit, 'Post to forum')
  await says(visit, 'Write a message.')
  await page.getByLabel('Your reply').fill('They were open at night.')
  await press(visit, 'Post to forum')
  await says(visit, 'Reply posted.')
  await at(visit, /#post-\d+$/)
  const answer = page.getByRole('article').nth(1)
  await answer.getByText('They were open at night.').waitFor()
  await expect.poll(() => answer.evaluate((one) => one === document.activeElement)).toBe(true)

  await answer.getByRole('button', { name: 'Edit' }).click()
  await answer.getByRole('textbox', { name: 'Message' }).fill('They were wide open at night.')
  await look(visit, `edit-${name}`)
  await answer.getByRole('button', { name: 'Save changes' }).click()
  await says(visit, 'Message saved.')
  await says(visit, 'They were wide open at night.')
  await answer.getByRole('button', { name: 'Delete' }).click()
  await agree(visit, 'Delete')
  await says(visit, 'Message removed.')
  await expect.poll(() => page.getByRole('article').count()).toBe(2)
  await says(visit, 'This message was removed.')

  await page.getByRole('article').first().getByRole('button', { name: 'Edit' }).click()
  await press(visit, 'Remove notes.txt')
  await agree(visit, 'Remove')
  await expect.poll(() => page.getByRole('button', { name: 'Remove notes.txt' }).count()).toBe(0)
  await press(visit, 'Cancel')

  await page.goto(`${page.url().split('#')[0]}/reply`)
  await expect.poll(() => page.getByLabel('Subject').inputValue()).toBe('Re: Do corals sleep?')
  await says(visit, /^You have made \d of the 20 posts allowed here for now\.$/)
  await page.getByRole('textbox', { name: 'Message' }).fill('Nobody knows yet.')
  await look(visit, `reply-${name}`)
  await press(visit, 'Post to forum')
  await says(visit, 'Nobody knows yet.')
  expect(await visit.problems()).toEqual([])
})

test.each(both)('a discussion with many posts: %s', long, async (name, window) => {
  const id = await forum(`Long talks ${name}`, { rating_roles: 'staff', rating_max: 10, show_word_count: true })
  await make.gradeItem({ activity_id: id, max_points: 10 })
  const talk = await discussion(id, 'teacher', 'What does a reef need?', 'Name **one** thing, and say why.\n\n- Light\n- Warmth')
  await discussion(id, 'student2', 'A newer talk', 'Hello.', { last_post_at: ago(1) })
  const light = await post(talk.id, 'student1', 'Light, because the algae in the coral need it.', { parent_id: talk.opening, subject: 'Light' })
  const deep = await post(talk.id, 'student2', 'And clear water, so the light comes in.', { parent_id: light, edited_at: ago(3), edited_by: ids.teacher })
  const deeper = await post(talk.id, 'student3', 'How deep does it go?', { parent_id: deep })
  await post(talk.id, 'teacher', 'About 30 metres. Well asked!', { parent_id: deeper, private_to_user_id: ids.student3 })
  await post(talk.id, 'student4', 'Gone', { parent_id: talk.opening, deleted_at: ago(1) })
  await make.postRating({ post_id: light, user_id: ids.assistant, rating: 7 })

  const visit = await program.open('teacher', window)
  const { page } = visit
  await visit.go(`/discussions/${talk.id}`)
  await says(visit, /Private reply to/)
  await says(visit, 'This message was removed.')
  expect(await page.getByText('New', { exact: true }).count()).toBe(3)
  await look(visit, `thread-${name}`)
  const rate = page.getByLabel('Rate this message by Amara Osei')
  await rate.selectOption('9')
  await says(visit, 'Average of ratings: 8 / 10 (2)')
  // Read by now, but the mark stays while the page is open.
  expect(await page.getByText('New', { exact: true }).count()).toBe(3)

  await page.getByLabel('Display mode').selectOption('Display replies in threaded form')
  await page.locator('summary').first().waitFor()
  await look(visit, `threaded-${name}`)
  await page.locator('summary').first().click()
  await page.getByRole('article').nth(1).getByRole('button', { name: 'Reply' }).click()
  await page.getByLabel('Reply privately').check()
  await page.getByLabel('Your reply').fill('Right!')
  await look(visit, `quick-reply-${name}`)
  await press(visit, 'Post to forum')
  await says(visit, 'Reply posted.')
  // The new post is folded in this mode, and the one in the address opens.
  await says(visit, 'Right!')
  await page.getByLabel('Display mode').selectOption('Display replies in nested form')
  await page.locator('summary').first().waitFor({ state: 'detached' })

  await press(visit, 'Discussion actions')
  await page.getByRole('menuitem', { name: 'Lock this discussion' }).click()
  await says(visit, 'This discussion is locked. Students can read it but not reply.')
  await page.getByRole('link', { name: 'Newer discussion: A newer talk' }).click()
  await page.getByRole('heading', { name: 'A newer talk', level: 2 }).waitFor()
  // What the first visit has seen is not new to the second.
  await visit.go(`/discussions/${talk.id}?post=${deep}`)
  await at(visit, new RegExp(`^/discussions/${talk.id}#post-${deep}$`))
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe(`post-${deep}`)
  expect(await page.getByText('New', { exact: true }).count()).toBe(0)
  expect(await visit.problems()).toEqual([])

  const student = await program.open('student1', window)
  await student.go(`/discussions/${talk.id}`)
  await says(student, 'You can read it but not reply.')
  expect(await student.page.getByText('30 metres').count()).toBe(0)
  await look(student, `thread-student-${name}`)
})

test('more posts than one page holds', long, async () => {
  const talk = await discussion(await forum('A long list'), 'teacher', 'Count to thirty', 'One each.')
  const posts: number[] = []
  for (let i = 1; i <= 30; i++) posts.push(await post(talk.id, 'student2', `Number ${i}.`, { parent_id: talk.opening }))
  const visit = await program.open('student1')
  const { page } = visit
  const last = page.getByText('Number 30.')
  await visit.go(`/discussions/${talk.id}`)
  await says(visit, 'Number 25.')
  expect(await last.count()).toBe(0)
  await page.getByRole('link', { name: 'Page 2' }).click()
  await last.waitFor()
  await page.getByRole('link', { name: 'Page 1' }).click()
  await says(visit, 'Number 1.')
  // The address of a post opens the page that it is on, and the way back to page 1 works from there.
  await visit.go(`/discussions/${talk.id}#post-${posts[29]}`)
  await last.waitFor()
  await page.getByRole('link', { name: 'Page 1' }).click()
  await says(visit, 'Number 1.')
  expect(await visit.problems()).toEqual([])
})

test.each(both)('a blog, one single discussion, questions and announcements: %s', long, async (name, window) => {
  const blog = await forum(`Reef diary ${name}`, { type: 'blog' })
  const { opening } = await discussion(blog, 'teacher', 'Day one', 'We went out **early**.\n\nThe water was flat.', { is_pinned: true })
  await make.file({ attachable_type: 'post', attachable_id: opening, name: 'route.pdf' })
  const single = await forum(`One question ${name}`, { type: 'single' })
  await discussion(single, 'teacher', `One question ${name}`, 'Why is the sea salt?')
  const questions = await forum(`Ask and answer ${name}`, { type: 'qanda' })
  const asked = await discussion(questions, 'teacher', 'What is a polyp?', 'In your own words.')
  await post(asked.id, 'student2', 'A tiny animal.', { parent_id: asked.opening })
  const board = await forum(`News ${name}`, { students_can_start: false, subscription_mode: 'forced' })
  const empty = await forum(`Nothing yet ${name}`)
  await discussion(board, 'teacher', 'No class on Friday', 'Enjoy the sun.')

  const visit = await program.open('student1', window)
  const { page } = visit
  await visit.go(home(blog))
  await says(visit, 'The water was flat.')
  await look(visit, `blog-${name}`)
  await page.getByRole('link', { name: /^Discuss this topic ?: Day one$/ }).click()
  await at(visit, /^\/discussions\/\d+$/)

  await visit.go(home(single))
  await says(visit, 'Why is the sea salt?')
  await press(visit, 'Reply')
  await page.getByLabel('Your reply').fill('Rivers bring it.')
  await press(visit, 'Post to forum')
  await page.getByRole('article').nth(1).getByText('Rivers bring it.').waitFor()
  await at(visit, new RegExp(`^${home(single)}#post-`))
  await look(visit, `single-${name}`)

  await visit.go(home(questions))
  await says(visit, 'Post your answer to a question to see what others answered.')
  await visit.go(`/discussions/${asked.id}`)
  await says(visit, 'Post your answer to see what others answered.')
  expect(await page.getByText('A tiny animal.').count()).toBe(0)
  await look(visit, `question-${name}`)

  await visit.go(home(board))
  await says(visit, 'Only staff can post announcements. Everyone in the course is told about new ones.')
  await look(visit, `announcements-${name}`)
  await visit.go(home(empty))
  await says(visit, 'No discussions yet')
  await look(visit, `empty-${name}`)
})

test.each(both)('searching: %s', long, async (name, window) => {
  const id = await forum(`Find it ${name}`)
  await discussion(id, 'teacher', 'Clownfish', `They live in anemones. ${'The anemone keeps them safe. '.repeat(20)}Ask me about clownfish.`)
  const visit = await program.open('student1', window)
  const { page } = visit
  await visit.go(`/activities/${id}/search?search=clownfish`)
  await says(visit, '1 message found')
  await look(visit, `search-${name}`)
  await page.getByLabel('Words').fill('shark')
  await press(visit, 'Search')
  await says(visit, 'No messages found')
  expect(await visit.problems()).toEqual([])
})

test.each(both)('staff mark a whole forum and see who is told about it: %s', long, async (name, window) => {
  const id = await forum(`Marked talk ${name}`, { grade_max: 10 })
  await make.gradeItem({ activity_id: id, max_points: 10 })
  await discussion(id, 'student1', 'My reef', 'It is **blue**.')
  const visit = await program.open('teacher', window)
  const { page } = visit
  await visit.go(`/activities/${id}/grade-people`)
  await page.getByText('Read messages').first().click()
  const form = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Amara Osei' }) })
  await form.getByLabel('Mark out of 10').fill('11')
  await form.getByRole('button', { name: 'Save the mark of Amara Osei' }).click()
  await form.locator('.text-error').first().waitFor()
  if (shots) await visit.shot(`${shots}/grade-${name}.png`)
  // The browser does not know the highest mark, so that was the server.
  expect(await visit.problems()).toEqual(['400: /api/forums.grade'])
  await form.getByLabel('Mark out of 10').fill('8.5')
  await form.getByLabel('Feedback').fill('Lovely colours.')
  await form.getByRole('button', { name: 'Save the mark of Amara Osei' }).click()
  await says(visit, 'Mark saved for Amara Osei.')

  await visit.go(`/activities/${id}/subscribers`)
  await page.getByLabel('Search people').fill('Ben')
  await at(visit, /search=Ben$/)
  await expect.poll(() => page.locator('tbody tr').count()).toBe(1)
  await press(visit, 'Subscribe Ben Carter')
  await page.getByRole('button', { name: 'Subscribe Ben Carter', pressed: true }).waitFor()
  await look(visit, `subscribers-${name}`)
})

test.each(both)('what a person chooses for all forums: %s', long, async (name, window) => {
  const visit = await program.open('student4', window)
  const { page } = visit
  await visit.go('/preferences/forum')
  await page.getByLabel('Email digest type').selectOption('Complete (daily email with full posts)')
  await page.getByLabel('Highlight new posts for me').uncheck()
  await press(visit, 'Save changes')
  await says(visit, 'Changes saved')
  await look(visit, `preferences-${name}`)
  await visit.go('/preferences/forum')
  await expect.poll(() => page.getByLabel('Email digest type').inputValue()).toBe('full')
  expect(await page.getByLabel('Highlight new posts for me').isChecked()).toBe(false)
})

test.each(both)('the settings of a forum: %s', long, async (name, window) => {
  const id = await forum(`Settings ${name}`)
  const visit = await program.open('teacher', window)
  const { page } = visit
  await visit.go(`${home(id)}/edit`)
  // The part of the forum itself comes a moment after the rest.
  await page.getByLabel('Grade type').waitFor({ state: 'attached' })
  await press(visit, /^Expand all/)
  await page.getByLabel('Grade type').selectOption('Points')
  await page.getByLabel('Who can rate posts').selectOption('Everyone in the course')
  await page.getByLabel('Maximum number of attachments').fill('200')
  await press(visit, 'Save and display')
  await says(visit, 'Enter a whole number from 0 to 100.')
  if (shots) await visit.shot(`${shots}/settings-${name}.png`)
  // What belongs to the type of the activity is checked by the server.
  expect(await visit.problems()).toEqual(['400: /api/content.change'])
  await page.getByLabel('Maximum grade').fill('10')
  await page.getByLabel('Maximum number of attachments').fill('5')
  await page.getByLabel('Who can rate posts').selectOption('No ratings')
  await press(visit, 'Save and display')
  await at(visit, new RegExp(`^${home(id)}$`))
  // Four tabs are too many for a phone.
  if (name === 'phone') await choose(visit, 'More', 'Grade people')
  else await page.getByRole('link', { name: 'Grade people', exact: true }).click()
  await says(visit, 'One mark for everything a student posted in this forum.')
  expect(await visit.problems()).toEqual([])
})
