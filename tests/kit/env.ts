// Runs before anything of the program is loaded, because server/config.ts reads these once.
import { tmpdir } from 'node:os'
import path from 'node:path'

const run = process.env.TEST_RUN ?? String(process.pid)
const worker = process.env.VITEST_POOL_ID ?? 'main'

/** Files of this run. tests/kit/setup.ts deletes the folder at the end. */
export const runFolder = path.join(tmpdir(), `noodle-test-${run}`)

/** Every database of the tests starts with this, and only such a database is ever emptied or dropped. */
export const prefix = 'n2_test_'

Object.assign(process.env, {
  NODE_ENV: 'test',
  APP_ENV: 'testing',
  APP_KEY: `base64:${Buffer.alloc(32, 'only for tests').toString('base64')}`,
  APP_URL: 'http://localhost:8090',
  DB_HOST: process.env.TEST_DB_HOST ?? '127.0.0.1',
  DB_PORT: process.env.TEST_DB_PORT ?? '5440',
  DB_USERNAME: process.env.TEST_DB_USERNAME ?? 'noodle',
  DB_PASSWORD: process.env.TEST_DB_PASSWORD ?? '',
  // Does not exist: takeDatabase() says which one it is.
  DB_DATABASE: `${prefix}none`,
  MAIL_MAILER: 'log',
  STORAGE_FOLDER: path.join(runFolder, worker),
  BACKUP_FOLDER: '',
  ADDONS: 'false',
  LOG_LEVEL: 'silent',
})
