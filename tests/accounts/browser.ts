import type { Context } from '../../server/core/context.ts'
import { identify } from '../../server/core/session.ts'
import type { Db } from '../../server/db/client.ts'
import { accountsRouter } from '../../server/modules/accounts/router.ts'

/** A browser at an address of its own, for what is about logging in. */
export function openBrowser(db: Db, ip = '192.0.2.1') {
  const cookies: Record<string, string> = {}
  const visit = (headers: Record<string, string> = {}): Promise<Context> => {
    const request = {
      cookies: { ...cookies },
      headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Safari/537.36', ...headers },
      protocol: 'http',
      hostname: 'localhost',
      url: '/api/x',
    }
    const reply = {
      setCookie(name: string, value: string) {
        cookies[name] = value
      },
      clearCookie: (name: string) => void delete cookies[name],
    }
    return identify({ db, user: null, session: null, ip, memo: new Map(), web: { request, reply } as never })
  }
  return {
    cookies,
    visit,
    /** Each call is a request of its own. */
    ask: async <Answer>(call: (api: ReturnType<typeof accountsRouter.createCaller>) => Promise<Answer>): Promise<Answer> => call(accountsRouter.createCaller(await visit())),
    who: async () => (await visit()).user?.id ?? null,
  }
}

/** The status and the fields of what went wrong, or 'ok'. */
export async function wrong(call: Promise<unknown>): Promise<string | Record<string, string>> {
  try {
    await call
    return 'ok'
  } catch (error) {
    const { code, cause } = error as { code?: string; cause?: { fields?: Record<string, string>; issues?: { path: string[]; message: string }[] } }
    if (cause?.fields) return cause.fields
    if (cause?.issues) return Object.fromEntries(cause.issues.map(({ path, message }) => [path.join('.'), message]))
    if (!code) throw error
    return code
  }
}

export const newPassword = 'A-new-one-77'
export const twice = { password: newPassword, password_confirmation: newPassword }
