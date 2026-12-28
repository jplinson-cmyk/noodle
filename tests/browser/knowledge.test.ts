import { afterAll, beforeAll, expect, test } from 'vitest'
import { type GlossaryFormat, glossaryFormats, namesAuthors } from '../../shared/knowledge.ts'
import { type Given, type Make, makers, readColumns } from '../kit/make.ts'
import { type Look, type Program, startProgram, type Visit, type Who } from './kit.ts'

let program: Program
let make: Make
let section: { id: number; course_id: number }
const ids = {} as Record<Who, number>

beforeAll(async () => {
  program = await startProgram()
  make = makers(program.db, await readColumns(program.db))
  const wiki = await program.db.selectFrom('activities').select(['section_id', 'course_id']).where('type', '=', 'wiki').executeTakeFirstOrThrow()
  section = { id: wiki.section_id, course_id: wiki.course_id }
  for (const { id, email } of await program.db.selectFrom('users').select(['id', 'email']).where('email', 'like', '%@noodle.test').execute()) {
    ids[email.split('@')[0] as Who] = id
  }
}, 180_000)
afterAll(() => program?.stop())

/** For looking at the pages: SHOTS=folder npx vitest run tests/browser/knowledge.test.ts */
const shots = process.env.SHOTS
const long = { timeout: 120_000 }
const press = ({ page }: Visit, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).click()
const follow = ({ page }: Visit, name: string | RegExp) => page.getByRole('link', { name, exact: typeof name === 'string' }).click()
const agree = ({ page }: Visit, name: string) => page.getByRole('alertdialog').getByRole('button', { name, exact: true }).click()
const says = ({ page }: Visit, text: string | RegExp) => page.getByText(text).first().waitFor()
const silent = ({ page }: Visit, text: string | RegExp) => page.getByText(text).first().waitFor({ state: 'detached' })
const type = ({ page }: Visit, label: string, text: string) => page.getByLabel(label, { exact: true }).fill(text)
const at = ({ page }: Visit, path: RegExp) => page.waitForURL((url) => path.test(url.pathname + url.search))
/** A tab of a wiki page, or of the activity. On a phone the last ones stand in the menu More. */
const tab = async ({ page }: Visit, name: string, row = 'Wiki page') => {
  const tabs = page.getByRole('navigation', { name: row, exact: true })
  const link = tabs.getByRole('link', { name, exact: true })
  if (await link.isVisible()) return link.click()
  await tabs.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name, exact: true }).click()
}
/** A link in the text itself. */
const read = ({ page }: Visit, name: string) => page.locator('.reading').getByRole('link', { name, exact: true })
/** refused: the call that the server is meant to refuse. */
const look = async (visit: Visit, name: string, refused?: string) => {
  await visit.page.waitForLoadState('networkidle')
  if (shots) await visit.shot(`${shots}/${name}.png`)
  expect([name, (await visit.problems()).filter((problem) => !refused || !problem.includes(refused))]).toEqual([name, []])
}
const both: [string, Look][] = [
  ['phone', { width: 390, height: 800, dark: true }],
  ['wide', {}],
]

const glossary = async (title: string, settings: Partial<Given<'glossaries'>> = {}) => (await make.glossary({ section_id: section.id, title }, settings)).id
const entry = (activity_id: number, who: Who, concept: string, given: Partial<Given<'glossary_entries'>> = {}) =>
  make.glossaryEntry({ activity_id, user_id: ids[who], concept, definition: `What **${concept}** means.`, is_approved: true, ...given })
const wiki = async (title: string, settings: Partial<Given<'wikis'>> = {}, given: Partial<Given<'activities'>> = {}) =>
  (await make.wiki({ section_id: section.id, title, ...given }, { first_page: 'Home', ...settings })).id
const page = async (activity_id: number, title: string, texts: [Who, string][], given: Partial<Given<'wiki_pages'>> = {}) => {
  const { id } = await make.wikiPage({ activity_id, title, ...given })
  for (const [who, body] of texts) await make.wikiVersion({ wiki_page_id: id, user_id: ids[who], body })
  return id
}

test.each(both)('a class reads, searches and approves the entries of a glossary: %s', long, async (window, size) => {
  // The words of the other window would be linked first.
  await program.db.updateTable('glossary_entries').set({ is_linked: false }).execute()
  const id = await glossary(`Reef words ${window}`, { display_format: 'full_author', allows_comments: true })
  const coral = await entry(id, 'teacher', 'Coral', { is_linked: true, is_whole_word: true })
  await make.glossaryAlias({ glossary_entry_id: coral.id, name: 'Polyp' })
  await entry(id, 'teacher', '4 metre rule', { definition: 'Stay 4 metres from a coral.' })
  await entry(id, 'student1', 'Tide', { is_approved: false })
  const { id: category } = await make.glossaryCategory({ activity_id: id, name: 'Animals' })
  await make.glossaryCategoryEntry({ glossary_entry_id: coral.id, glossary_category_id: category })

  const teacher = await program.open('teacher', size)
  await teacher.go(`/activities/${id}`)
  await teacher.page.getByRole('heading', { level: 2, name: 'Special' }).waitFor()
  // A word of the glossary leads to its entry from the text of another one.
  expect(await read(teacher, 'coral').getAttribute('href')).toBe(`/activities/${id}/glossary/entries/${coral.id}`)
  await look(teacher, `glossary-${window}`)

  await press(teacher, 'C')
  await silent(teacher, 'Stay 4 metres from a')
  await press(teacher, 'Browse by category')
  await teacher.page.getByLabel('Category', { exact: true }).selectOption('Animals')
  await silent(teacher, 'Stay 4 metres from a')
  await look(teacher, `glossary-category-${window}`)
  await press(teacher, 'Browse by date')
  await teacher.page.getByLabel('Order', { exact: true }).selectOption('Oldest first')
  await at(teacher, /browse=date&sort=oldest$/)
  await type(teacher, 'Search the glossary', 'polyp')
  await silent(teacher, 'Stay 4 metres from a')
  await type(teacher, 'Search the glossary', 'nothing like it')
  await says(teacher, 'No entry matches your search')
  await look(teacher, `glossary-nothing-${window}`)

  await press(teacher, 'Pending approval (1)')
  await press(teacher, 'Approve Tide')
  await says(teacher, 'Entry approved.')
  await says(teacher, 'Pending approval (0)')
  await press(teacher, 'Browse by author')
  await look(teacher, `glossary-author-${window}`)

  // The page of one entry, with comments.
  const student = await program.open('student2', size)
  await student.go(`/activities/${id}`)
  await follow(student, /^Comments \(0\).*Tide$/)
  await type(student, 'Add a comment', 'Twice a day.\nI saw it.')
  await press(student, 'Save comment')
  await says(student, 'Comment added.')
  await says(student, 'Comments (1)')
  expect(await student.page.getByRole('button', { name: 'Edit' }).count()).toBe(0)
  expect(await student.page.title()).toMatch(/^Tide - /)
  await look(student, `entry-${window}`)
  await press(student, /^Delete the comment by/)
  await agree(student, 'Delete')
  await says(student, 'Comments (0)')

  await teacher.go(`/activities/${id}/glossary/entries/${coral.id}`)
  await press(teacher, 'Undo approval')
  await says(teacher, 'Entry hidden from students until you approve it.')
  await look(teacher, `entry-staff-${window}`)
  await teacher.go(`/activities/${id}/glossary/print`)
  await teacher.page.getByRole('heading', { level: 1, name: `Reef words ${window}` }).waitFor()
  await look(teacher, `print-${window}`)
})

test('shows the entries in every display format', long, async () => {
  const id = await glossary('Formats', { allows_comments: false })
  const { id: jib } = await entry(id, 'teacher', 'Jib')
  const visit = await program.open('student1', both[0]?.[1])
  for (const format of Object.keys(glossaryFormats) as GlossaryFormat[]) {
    await program.db.updateTable('glossaries').set({ display_format: format }).where('activity_id', '=', id).execute()
    await visit.go(`/activities/${id}`)
    const shown = visit.page.getByRole('article', { name: 'Jib' })
    await shown.waitFor()
    const text = await shown.innerText()
    expect([format, text.includes('means.'), text.includes('By '), text.includes('Question'), text.includes('Open')]).toEqual([
      format,
      format !== 'list',
      namesAuthors(format),
      format === 'faq',
      format === 'continuous',
    ])
    await look(visit, `format-${format}`)
  }
  // An address that somebody typed.
  await visit.go(`/activities/${id}/glossary/entries/${jib}9999999999999999999`)
  await look(visit, 'entry-gone', 'knowledge.glossary.entry')
  expect(await visit.page.getByText('What Jib means.').count()).toBe(0)
})

test.each(both)('a student writes an entry, changes it and deletes it: %s', long, async (window, size) => {
  const id = await glossary(`Boat words ${window}`, { approves_by_default: false, always_editable: true, auto_links: true })
  await make.glossaryCategory({ activity_id: id, name: 'Sails' })
  await entry(id, 'teacher', 'Keel')
  const visit = await program.open('student1', size)
  await visit.go(`/activities/${id}`)
  await follow(visit, 'Add entry')
  await visit.page.getByRole('heading', { level: 2, name: 'Add entry' }).waitFor()
  expect(await visit.page.getByLabel(/^Link this entry/).isChecked()).toBe(true)
  await press(visit, 'Save entry')
  await says(visit, 'Enter a concept.')
  await says(visit, 'Enter a definition.')
  await type(visit, 'Concept', 'keel')
  await type(visit, 'Definition', 'The front sail.')
  await press(visit, 'Save entry')
  await says(visit, 'This concept is already in the glossary.')
  await look(visit, `entry-wrong-${window}`, 'knowledge.glossary.save')

  await type(visit, 'Concept', 'Jib')
  await type(visit, 'Keywords', 'Foresail\nHeadsail')
  await visit.page.getByLabel('Sails').check()
  await visit.page.getByLabel('Attachments').setInputFiles({ name: 'jib.txt', mimeType: 'text/plain', buffer: Buffer.from('A sail') })
  await visit.page.getByRole('button', { name: 'Remove jib.txt' }).waitFor()
  await press(visit, 'Save entry')
  await says(visit, 'Entry saved. It appears for everyone when a teacher approves it.')
  await says(visit, 'Waiting for approval')
  await says(visit, 'Keywords: Foresail, Headsail')
  await says(visit, 'Categories: Sails')
  await look(visit, `entry-new-${window}`)

  await follow(visit, 'Edit')
  await visit.page.getByRole('heading', { level: 2, name: 'Edit entry' }).waitFor()
  await type(visit, 'Definition', 'The sail in front of the mast.')
  await press(visit, 'Delete jib.txt')
  await agree(visit, 'Delete')
  await says(visit, 'File deleted.')
  // What was typed is still there.
  expect(await visit.page.getByLabel('Definition', { exact: true }).inputValue()).toBe('The sail in front of the mast.')
  await look(visit, `entry-form-${window}`)
  await press(visit, 'Save entry')
  await says(visit, 'The sail in front of the mast.')
  await press(visit, 'Delete')
  await agree(visit, 'Delete')
  await at(visit, new RegExp(`^/activities/${id}$`))
  await says(visit, 'Entry deleted.')
  // The question for the entry goes out once more while the page leaves it, and it is gone then.
  await visit.page.getByText('What Keel means.').waitFor()
  expect((await visit.problems()).filter((problem) => !problem.endsWith('knowledge.glossary.entry'))).toEqual([])
})

test.each(both)('a teacher sets a glossary up, sorts it into categories and imports entries: %s', long, async (window, size) => {
  const visit = await program.open('teacher', size)
  const { page } = visit
  await visit.go(`/courses/${section.course_id}/sections/${section.id}/activities/create/glossary`)
  await type(visit, 'Name', `Rope words ${window}`)
  await page.getByLabel('Allow comments on entries').check()
  await page.getByText('Appearance', { exact: true }).click()
  await page.getByLabel('Display format').selectOption('Questions and answers')
  await page.getByLabel('Entries on a page').fill('0')
  await press(visit, 'Save and display')
  await says(visit, 'Enter a whole number from 1 to 200.')
  await look(visit, `glossary-settings-${window}`, 'content.create')
  await page.getByLabel('Entries on a page').fill('5')
  await press(visit, 'Save and display')
  await says(visit, 'No entries here')
  await look(visit, `glossary-empty-${window}`)

  await tab(visit, 'Categories', 'Activity')
  await says(visit, 'No categories yet')
  await type(visit, 'New category', 'Knots')
  await press(visit, 'Add category')
  await says(visit, 'Category added.')
  await type(visit, 'New category', 'Knots')
  await press(visit, 'Add category')
  await says(visit, 'There is a category with this name already.')
  await press(visit, 'Rename Knots')
  await type(visit, 'Name', 'Good knots')
  await press(visit, 'Save')
  await page.getByRole('rowheader', { name: 'Good knots' }).waitFor()
  await look(visit, `categories-${window}`, 'knowledge.glossary.saveCategory')
  await press(visit, 'Delete Good knots')
  await agree(visit, 'Delete')
  await says(visit, 'No categories yet')

  await tab(visit, 'Import and export', 'Activity')
  const csv = (text: string) => page.getByLabel('CSV file').setInputFiles({ name: 'words.csv', mimeType: 'text/csv', buffer: Buffer.from(text) })
  await csv('concept,definition\nBowline,\n,A knot')
  await page.getByRole('button', { name: 'Remove words.csv' }).waitFor()
  await press(visit, 'Import')
  await says(visit, 'Row 2: Enter a definition.')
  await look(visit, `import-${window}`, 'knowledge.glossary.importEntries')
  await csv('concept,definition,categories\nBowline,A loop that holds.,Knots\nbowline,Twice.,\nSplice,Two ropes made one.,')
  await silent(visit, 'Row 2: Enter a definition.')
  await press(visit, 'Import')
  await says(visit, '2 entries added. One was already in the glossary.')
  await says(visit, 'A loop that holds.')
  await look(visit, `glossary-faq-${window}`)
})

test.each(both)('a class writes a wiki together: %s', long, async (window, size) => {
  const id = await wiki(`Sea book ${window}`)
  const ada = await program.open('student1', size)
  await ada.go(`/activities/${id}`)
  await says(ada, 'This page has not been written yet')
  await look(ada, `wiki-missing-${window}`)
  await follow(ada, 'Write this page')
  await press(ada, 'Save')
  await says(ada, 'Write the text of the page.')
  await type(ada, 'Page text', 'Read about [[Waves]] first.\n\n[[Home|This page]] is the start.')
  await look(ada, `wiki-edit-${window}`)
  await press(ada, 'Save')
  await says(ada, 'Page created.')
  await says(ada, /^Last changed by/)
  await look(ada, `wiki-view-${window}`)
  await ada.page.getByRole('link', { name: 'Waves (not written yet)' }).click()
  await ada.page.getByRole('heading', { level: 2, name: 'Waves' }).waitFor()
  await follow(ada, 'Write this page')
  await type(ada, 'Page text', 'The wind makes them. Back [[Home]].')
  await press(ada, 'Save')
  await read(ada, 'Home').click()
  await read(ada, 'Waves').waitFor()

  // Somebody else has to wait, and staff can take the page over.
  await tab(ada, 'Edit')
  await ada.page.getByLabel('Page text', { exact: true }).waitFor()
  await type(ada, 'Page text', 'Text by the student.')
  // A link away asks first, and staying keeps the text.
  await ada.page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link').first().click()
  await ada.page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click()
  expect(await ada.page.getByLabel('Page text', { exact: true }).inputValue()).toBe('Text by the student.')
  const ben = await program.open('student2', size)
  await ben.go(`/activities/${id}?space=all&title=Home&tab=edit`)
  await says(ben, /is writing in this page now/)
  expect(await ben.page.getByRole('button', { name: 'Take over' }).count()).toBe(0)
  await look(ben, `wiki-locked-${window}`)
  const teacher = await program.open('teacher', size)
  await teacher.go(`/activities/${id}?space=all&title=Home&tab=edit`)
  await press(teacher, 'Take over')
  await agree(teacher, 'Take over')
  await type(teacher, 'Page text', 'Text by the teacher.\nRead about [[Waves]] first.')
  await press(teacher, 'Save')
  await says(teacher, 'New version saved.')

  // The first save tells the student, who keeps the text, and the second one goes over the newer version.
  await press(ada, 'Save')
  await says(ada, /^Someone saved this page while you were writing/)
  await look(ada, `wiki-newer-${window}`, 'knowledge.wiki.save')
  expect(await ada.page.getByLabel('Page text', { exact: true }).inputValue()).toBe('Text by the student.')
  await press(ada, 'Save')
  await says(ada, 'New version saved.')

  await tab(teacher, 'History')
  await teacher.page.getByRole('rowheader', { name: '3 Current' }).waitFor()
  await press(teacher, 'Compare selected')
  await says(teacher, 'Choose two versions to compare.')
  await teacher.page.getByLabel('Compare from version 3').check()
  await teacher.page.getByLabel('Compare to version 2').check()
  await press(teacher, 'Compare selected')
  await teacher.page.getByRole('heading', { name: 'From version 2 to version 3' }).waitFor()
  await says(teacher, 'Text by the student.')
  await look(teacher, `wiki-compare-${window}`)
  await press(teacher, 'Show version 2')
  await teacher.page.getByRole('heading', { name: 'Version 2' }).waitFor()
  await look(teacher, `wiki-version-${window}`)
  await press(teacher, 'Restore version 2')
  await agree(teacher, 'Restore')
  await says(teacher, 'Version 2 is the current text again.')
  // The page itself opens, with the old text on it.
  await says(teacher, /^Last changed by/)
  await says(teacher, 'Text by the teacher.')
  await tab(teacher, 'History')
  await press(teacher, 'Delete version 1')
  await agree(teacher, 'Delete')
  await says(teacher, 'Version 1 deleted.')
  await teacher.page.getByRole('rowheader', { name: '1', exact: true }).waitFor({ state: 'detached' })
  await look(teacher, `wiki-history-${window}`)
})

test.each(both)('comments, files, map and administration of a wiki: %s', long, async (window, size) => {
  const id = await wiki(`Shore book ${window}`)
  await page(id, 'Home', [['student1', 'Start at the [[Beach]] or the [[Cliff]].']])
  await page(id, 'Beach', [
    ['student2', 'Sand.'],
    ['teacher', 'Sand and [[Home]].'],
  ])
  await page(id, 'Lost cave', [['student2', 'Nobody links here.']])
  const visit = await program.open('teacher', size)
  await visit.go(`/activities/${id}`)
  await tab(visit, 'Comments')
  await says(visit, 'No comments on this page')
  await press(visit, 'Add comment')
  await says(visit, 'Write a comment.')
  await type(visit, 'Your comment', 'Good **start**.')
  await press(visit, 'Add comment')
  await says(visit, 'Comment added.')
  await visit.page.locator('strong', { hasText: 'start' }).waitFor()
  expect(await visit.page.getByLabel('Your comment', { exact: true }).inputValue()).toBe('')
  await look(visit, `wiki-comments-${window}`)
  await press(visit, /^Remove the comment by/)
  await agree(visit, 'Remove')
  await says(visit, 'No comments on this page')

  await tab(visit, 'Map')
  await says(visit, 'Lost cave')
  await look(visit, `wiki-map-${window}`)
  for (const [kind, text] of [
    ['Page index', 'Every page that links lead to, starting from the first page.'],
    ['Links of this page', 'Pages that link here'],
    ['Orphaned pages', 'Pages that no other page links to.'],
  ] as const) {
    await visit.page.getByLabel('Show', { exact: true }).selectOption(kind)
    await says(visit, text)
    await look(visit, `wiki-map-${kind.toLowerCase().replaceAll(' ', '-')}-${window}`)
  }

  await tab(visit, 'Files')
  await says(visit, 'No files on this page')
  await press(visit, 'Save files')
  await says(visit, 'Choose a file.')
  await visit.page.getByLabel('Add files').setInputFiles({ name: 'Notes [2].txt', mimeType: 'text/plain', buffer: Buffer.from('Notes') })
  await visit.page.getByRole('button', { name: /^Remove Notes/ }).waitFor()
  await press(visit, 'Save files')
  await says(visit, 'Files added.')
  await says(visit, /^\[Notes 2\.txt\]\(\/files\/\d+\)$/)
  await look(visit, `wiki-files-${window}`)
  await press(visit, /^Delete Notes/)
  await agree(visit, 'Delete')
  await says(visit, 'No files on this page')

  await tab(visit, 'Administration')
  await press(visit, 'Remove Beach')
  await agree(visit, 'Remove')
  await says(visit, 'Removed pages')
  await look(visit, `wiki-administration-${window}`)
  await press(visit, 'Restore Beach')
  await says(visit, 'Page restored.')
  await silent(visit, 'Removed pages')
  await look(visit, `wiki-administration-after-${window}`)
})

test.each(both)('each student has a wiki of their own, and its settings say what stays: %s', long, async (window, size) => {
  const id = await wiki(`Diary ${window}`, { mode: 'individual' })
  await page(id, 'Home', [['student1', 'Dear diary.']], { space: `u${ids.student1}`, user_id: ids.student1 })
  const teacher = await program.open('teacher', size)
  await teacher.go(`/activities/${id}?space=u${ids.student1}`)
  await says(teacher, 'Dear diary.')
  await look(teacher, `wiki-individual-${window}`)
  await teacher.page.getByLabel('Wiki of').selectOption({ value: `u${ids.student2}` })
  await says(teacher, 'This page has not been written yet')
  await tab(teacher, 'Settings', 'Activity')
  await says(teacher, 'This stays as it is, because people have already written pages.')
  expect(await teacher.page.getByLabel('Wiki mode').isDisabled()).toBe(true)
  expect(await teacher.page.getByLabel('First page name').isDisabled()).toBe(true)
  await look(teacher, `wiki-settings-${window}`)

  const student = await program.open('student2', size)
  await student.go(`/activities/${id}?space=u${ids.student1}&title=Home`)
  await student.page.getByRole('alert').waitFor()
  await look(student, `wiki-not-yours-${window}`, 'knowledge.wiki.page')

  // Without a group there is no wiki, and staff hear that pages are out of sight.
  const grouped = await wiki(`Team book ${window}`, {}, { group_mode: 'separate' })
  await page(grouped, 'Home', [['student1', 'For all.']])
  const alone = await program.open('student5', size)
  await alone.go(`/activities/${grouped}`)
  await says(alone, /^Each group writes its own wiki here, and you are not in a group yet/)
  await look(alone, `wiki-none-${window}`)
  await teacher.go(`/activities/${grouped}`)
  await says(teacher, /^Students cannot open some pages of this wiki/)
  await look(teacher, `wiki-hides-${window}`)

  // A closed wiki is there to read. The tab that is marked is the one on the screen.
  const closed = await wiki(`Old book ${window}`, {}, { closes_at: new Date(Date.now() - 60_000) })
  await alone.go(`/activities/${closed}?space=all&title=Nowhere&tab=history`)
  await says(alone, 'You can read this wiki, but you cannot change it or comment on it.')
  await says(alone, 'This page has not been written yet')
  const tabs = alone.page.getByRole('navigation', { name: 'Wiki page', exact: true })
  expect(await tabs.locator('[aria-current]').innerText()).toBe('View')
  expect([await tabs.getByRole('link', { name: 'Edit' }).count(), await alone.page.getByRole('link', { name: 'Write this page' }).count()]).toEqual([0, 0])
  await look(alone, `wiki-closed-${window}`)
})
