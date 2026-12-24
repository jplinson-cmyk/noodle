import { existsSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'

/** The folder of the program. */
export const root = path.resolve(import.meta.dirname, '..')

if (process.env.NODE_ENV !== 'test' && existsSync(path.join(root, '.env'))) process.loadEnvFile(path.join(root, '.env'))

const text = z
  .string()
  .optional()
  .transform((value) => (value === undefined || value === '' || value === 'null' ? null : value))
const flag = (start: boolean) => text.transform((value) => (value === null ? start : value === 'true'))
const number = (start: number) => text.transform((value) => (value === null ? start : Number(value))).pipe(z.number().finite())
const folder = (start: string) => text.transform((value) => path.resolve(root, value ?? start))

/** The names are those of Noodle 1, so the .env file of an existing site can stay. */
const env = z
  .object({
    APP_ENV: text,
    APP_KEY: text,
    APP_URL: text.pipe(z.url({ protocol: /^https?$/ }).nullable()),
    APP_PREVIOUS_KEYS: text,
    HOST: text,
    PORT: number(8090),
    TRUSTED_PROXIES: text,
    DB_HOST: text,
    DB_PORT: number(5432),
    DB_DATABASE: text,
    DB_USERNAME: text,
    DB_PASSWORD: text,
    MAIL_MAILER: text,
    MAIL_SCHEME: text,
    MAIL_HOST: text,
    MAIL_PORT: number(2525),
    MAIL_USERNAME: text,
    MAIL_PASSWORD: text,
    MAIL_FROM_ADDRESS: text,
    STORAGE_FOLDER: folder('storage/app/private'),
    BACKUP_FOLDER: text,
    ADDONS: flag(true),
    ADDONS_FOLDER: folder('addons'),
    MAX_UPLOAD_MB: number(512),
    LOG_LEVEL: text,
  })
  .parse(process.env)

export const config = {
  production: env.APP_ENV === 'production',
  /** base64:... of 32 bytes. core/secret.ts says what to do when it is missing. */
  keys: [env.APP_KEY, ...(env.APP_PREVIOUS_KEYS?.split(',') ?? [])].filter((key) => key !== null),
  url: new URL(env.APP_URL ?? `http://localhost:${env.PORT}`),
  host: env.HOST ?? '127.0.0.1',
  port: env.PORT,
  proxies: env.TRUSTED_PROXIES?.split(',').map((address) => address.trim()) ?? [],
  database: {
    host: env.DB_HOST ?? '127.0.0.1',
    port: env.DB_PORT,
    database: env.DB_DATABASE ?? 'noodle',
    user: env.DB_USERNAME ?? 'noodle',
    password: env.DB_PASSWORD ?? undefined,
  },
  mail: {
    /** smtp, or log: written to the folder "mail" of the storage instead of sent. */
    mailer: env.MAIL_MAILER ?? 'log',
    secure: env.MAIL_SCHEME === 'smtps',
    host: env.MAIL_HOST ?? '127.0.0.1',
    port: env.MAIL_PORT,
    user: env.MAIL_USERNAME,
    password: env.MAIL_PASSWORD,
    from: env.MAIL_FROM_ADDRESS ?? 'hello@example.com',
  },
  storage: env.STORAGE_FOLDER,
  backupFolder: env.BACKUP_FOLDER,
  addons: env.ADDONS,
  addonsFolder: env.ADDONS_FOLDER,
  /** The most that anybody can upload at once, such as a backup. The setting max_upload_mb is lower. */
  maxUploadMb: env.MAX_UPLOAD_MB,
  logLevel: env.LOG_LEVEL ?? 'info',
}
