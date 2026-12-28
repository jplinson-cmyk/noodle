import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { sql } from 'kysely'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { config } from '../../server/config.ts'
import { runWaiting } from '../../server/core/jobs.ts'
import { runFolder } from '../kit/env.ts'
import { type Look, type Program, startProgram, type Visit } from './kit.ts'

let program: Program
let folder: string
beforeAll(async () => {
  folder = mkdtempSync(path.join(os.tmpdir(), 'noodle-test-'))
  program = await startProgram()
}, 180_000)
afterAll(async () => {
  await program?.stop()
  rmSync(folder, { recursive: true, force: true })
})

/** For looking at the pages: SHOTS=folder npx vitest run tests/browser/backups.test.ts */
const shots = process.env.SHOTS
const long = { timeout: 120_000 }
const press = ({ page }: Visit, name: string) => page.getByRole('button', { name, exact: true }).first().click()
const says = ({ page }: Visit, text: string | RegExp) => page.getByText(text).filter({ visible: true }).first().waitFor()
const title = ({ page }: Visit, name: string) => page.getByRole('heading', { level: 1, name, exact: true }).waitFor()
const look = async (visit: Visit, name: string, refused: string[] = []) => {
  await visit.page.waitForLoadState('networkidle')
  if (shots) await visit.shot(`${shots}/${name}.png`)
  expect([name, await visit.problems()]).toEqual([name, refused])
}
/** The program of these tests has no worker, so this does what waits, with the files of the program. */
const work = async () => {
  config.storage = path.join(runFolder, `browser-${process.pid}`)
  await runWaiting(program.db)
}
const both: [string, Look][] = [
  ['phone', { width: 390, height: 800, dark: true }],
  ['wide', {}],
]

test.each(both)('a course is backed up, saved, restored and deleted: %s', long, async (window, size) => {
  const admin = await program.open('admin', size)
  const { page } = admin
  await admin.go('/courses/1')
  const course = await page.getByRole('heading', { level: 1 }).innerText()
  await admin.go('/admin/backups')
  await title(admin, 'Backups')
  if (window === 'phone') await says(admin, 'No backups yet')

  await admin.go('/courses/1/backups')
  await title(admin, 'Backup')
  await page.getByLabel('Include enrolled people and their work').check()
  await page.getByLabel('Include grades').waitFor()
  await look(admin, `course-backups-${window}`)
  await press(admin, 'Back up now')
  await says(admin, 'Backup started. It appears in the list when it is ready.')
  await says(admin, 'Waiting')
  await press(admin, 'Back up now')
  await says(admin, 'A backup of this course is already being made. Wait for it to finish.')
  await look(admin, `course-backups-waiting-${window}`, ['400: /api/backups.start'])
  await work()
  console.log('ROW', JSON.stringify(await program.db.selectFrom('backups').selectAll().execute()), JSON.stringify((await sql`select name, state, data, start_after, now() from pgboss.job order by created_on desc limit 5`.execute(program.db)).rows))
  // The page finds out by itself.
  const save = page.getByRole('link', { name: 'Download', exact: true }).first()
  await save.waitFor()
  await look(admin, `course-backups-done-${window}`, ['400: /api/backups.start'])
  const [download] = await Promise.all([page.waitForEvent('download'), save.click()])
  const file = path.join(folder, download.suggestedFilename())
  expect(download.suggestedFilename()).toMatch(/^[a-z0-9-]+-\d{4}-\d\d-\d\d-\d{4}\.zip$/)
  await download.saveAs(file)

  const other = await program.open('admin', size)
  await other.go('/admin/backups')
  await other.page.getByRole('searchbox', { name: 'Search by course' }).fill('nothing like it')
  await says(other, 'No backups match')
  await other.page.getByRole('searchbox', { name: 'Search by course' }).fill(course)
  await other.page.waitForURL(/search=/)
  await other.page.getByRole('link', { name: 'Restore', exact: true }).first().waitFor()
  await look(other, `backups-${window}`)
  await other.page.getByRole('link', { name: 'Restore', exact: true }).first().click()
  await says(other, 'With people and their work.')
  await look(other, `restore-backup-${window}`)
  await other.page.getByRole('button', { name: 'Cancel', exact: true }).click()

  await says(other, 'Or use a backup on this site')
  await look(other, `restore-${window}`)
  await other.page.getByLabel('Backup file').setInputFiles(file)
  await says(other, path.basename(file))
  await other.page.getByRole('button', { name: 'Continue', exact: true }).click()
  await other.page.getByRole('heading', { level: 2, name: course, exact: true }).waitFor()
  const name = `Restored ${window}`
  await other.page.getByLabel('Course full name').fill(name)
  await other.page.getByLabel('Include people and their work').check()
  await look(other, `restore-file-${window}`)
  await other.page.getByRole('button', { name: 'Restore', exact: true }).click()
  await says(other, `Restoring ${name}. You can leave this page; it goes on without you.`)
  await look(other, `restore-waiting-${window}`)
  await work()
  await says(other, `${name} is restored. It is hidden from students until you show it.`)
  await look(other, `restore-done-${window}`)
  await other.page.getByRole('link', { name: 'Go to the new course', exact: true }).click()
  await title(other, name)

  await press(admin, 'Delete this backup')
  await says(admin, 'Delete this backup? The file cannot be brought back.')
  await page.getByRole('alertdialog').getByRole('button').last().click()
  await says(admin, 'Backup deleted.')
  await says(admin, 'No backups yet')
})

test('a file that is no backup is refused under its field, and a teacher gets no people', long, async () => {
  const admin = await program.open('admin', { width: 390, height: 800 })
  await admin.go('/admin/restore')
  await press(admin, 'Continue')
  await says(admin, 'Choose a backup file.')
  await admin.page.getByLabel('Backup file').setInputFiles({ name: 'holiday.zip', mimeType: 'application/zip', buffer: Buffer.from('PK no zip at all') })
  await says(admin, 'holiday.zip')
  await press(admin, 'Continue')
  await says(admin, 'This is not a Noodle course backup.')
  await look(admin, 'restore-refused', ['400: /api/backups.readFile'])

  const teacher = await program.open('teacher', {})
  await teacher.go('/courses/1/backups')
  await title(teacher, 'Backup')
  expect(await teacher.page.getByLabel('Include enrolled people and their work').count()).toBe(0)
  await look(teacher, 'course-backups-teacher')
})
