import { existsSync } from 'node:fs'
import path from 'node:path'

// Only what Node has itself: start.ts uses this before any package is there.

const folders =
  process.platform === 'win32'
    ? [`${process.env.ProgramFiles ?? 'C:/Program Files'}/PostgreSQL/16/bin`]
    : [
        '/usr/lib/postgresql/16/bin',
        '/usr/pgsql-16/bin',
        '/opt/homebrew/opt/postgresql@16/bin',
        '/usr/local/opt/postgresql@16/bin',
        '/Applications/Postgres.app/Contents/Versions/16/bin',
      ]

/** One of the programs that come with PostgreSQL 16, such as pg_dump. Where none is found, the PATH has to know it. */
export function postgres(name: string): string {
  const file = process.platform === 'win32' ? `${name}.exe` : name
  return folders.map((folder) => path.join(folder, file)).find(existsSync) ?? file
}
