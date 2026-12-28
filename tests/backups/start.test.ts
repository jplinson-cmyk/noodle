import { readFileSync } from 'node:fs'
import path from 'node:path'
import { parseEnv } from 'node:util'
import { expect, test } from 'vitest'
import { newSettings, restoredSettings } from '../../server/modules/backups/build-database.ts'

const example = readFileSync(path.join(import.meta.dirname, '../../.env.example'), 'utf8')

test('a new site gets its own key, password and port, and keeps the notes of the example', () => {
  const [one, other] = [newSettings(example), newSettings(example)]
  const { APP_KEY, DB_PASSWORD, ...rest } = parseEnv(one)
  expect(APP_KEY).toMatch(/^base64:[\w+/]{43}=$/)
  expect(DB_PASSWORD).toMatch(/^[0-9a-f]{48}$/)
  expect(rest).toMatchObject({ APP_ENV: 'production', DB_HOST: '127.0.0.1', DB_PORT: '5433', DB_USERNAME: 'noodle' })
  expect(Object.keys(parseEnv(one))).toEqual(Object.keys(parseEnv(example)))
  expect(one.match(/^#.*$/gm)).toEqual(example.match(/^#.*$/gm))
  expect(parseEnv(other).APP_KEY).not.toBe(APP_KEY)
})

test('a restored site uses its own folders and never the backups of the real one', () => {
  const old =
    'APP_KEY=base64:abc=\r\nDB_HOST=db.school.test\r\nDB_PORT=5433\r\nDB_USERNAME=site\r\nDB_PASSWORD="a$&b"\r\nSTORAGE_FOLDER=E:/files\r\nBACKUP_FOLDER="D:/Noodle backups"\r\n'
  const once = restoredSettings(old)
  expect(parseEnv(once)).toEqual({
    APP_KEY: 'base64:abc=',
    DB_HOST: '127.0.0.1',
    DB_PORT: '5433',
    DB_USERNAME: 'site',
    DB_PASSWORD: 'a$&b',
    STORAGE_FOLDER: 'storage/app/private',
    ADDONS_FOLDER: 'addons',
    BACKUP_FOLDER: expect.stringMatching(/^D:\/Noodle backups\/restored-\d{4}-\d\d-\d\d-\d{6}$/),
  })
  // The copy of a copy: beside the first, not inside it.
  expect(parseEnv(restoredSettings(once)).BACKUP_FOLDER).toMatch(/^D:\/Noodle backups\/restored-[\d-]+$/)
  expect(parseEnv(restoredSettings('BACKUP_FOLDER=\nDB_PORT=5432\n'))).toMatchObject({ BACKUP_FOLDER: '', DB_PORT: '5433' })
  // Its server may have worked without a password, or as the superuser.
  expect(parseEnv(restoredSettings('DB_USERNAME=postgres\nDB_PASSWORD=\n'))).toMatchObject({ DB_USERNAME: 'noodle', DB_PASSWORD: expect.stringMatching(/^[0-9a-f]{48}$/) })
})
