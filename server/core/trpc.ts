import { initTRPC, TRPCError } from '@trpc/server'
import { ZodError } from 'zod'
import type { Context, PersonContext } from './context.ts'
import { FieldErrors } from './errors.ts'
import { cleanAll } from './text.ts'
import { demandOpenSite, demandPerson, demandReady } from './visit.ts'

export type { Context, PersonContext }

/** The one form of every error, here and on the other addresses: a message, the status and what is wrong with which field. Nothing from inside the program. */
export function problem(error: TRPCError) {
  const { cause, code } = error
  const fields =
    cause instanceof FieldErrors
      ? cause.fields
      : cause instanceof ZodError
        ? // The first one of each field counts.
          Object.fromEntries(cause.issues.toReversed().map((issue) => [issue.path.join('.'), issue.message]))
        : undefined
  const message =
    code === 'INTERNAL_SERVER_ERROR'
      ? 'Something went wrong on our side. Please try again.'
      : cause instanceof ZodError
        ? (cause.issues[0]?.message ?? 'Something in the form is not right.')
        : // A call that does not exist, or JSON that cannot be read: tRPC would tell what it looked for.
          cause && !fields
          ? 'This request could not be understood.'
          : error.message
  return { message, fields, wait: (error as { wait?: number }).wait }
}

const t = initTRPC.context<Context>().create({
  errorFormatter({ shape, error }) {
    const { message, fields, wait } = problem(error)
    return { code: shape.code, message, data: { code: shape.data.code, httpStatus: shape.data.httpStatus, fields, wait } }
  },
})

export const router = t.router

/** Nobody has to be logged in, and it stays open during maintenance: only for logging in and out. */
export const always = t.procedure.use(async ({ ctx, type, getRawInput, next }) => {
  const result = await next({ getRawInput: async () => cleanAll(await getRawInput()) })
  // The next call in the same request must not see what was read before the change.
  if (type === 'mutation') ctx.memo.clear()
  return result
})

/** Nobody has to be logged in. */
export const open = always.use(async ({ ctx, next }) => {
  await demandOpenSite(ctx)
  return next()
})

/** Logged in, but there may be something left to do first. Only for the pages where that is done; ask demandProof() before showing anything of the person. */
export const loggedIn = open.use(({ ctx, next }) => {
  demandPerson(ctx)
  return next({ ctx: { user: ctx.user, session: ctx.session } })
})

/** Logged in, active, and nothing left to do first, such as agreeing to a policy. */
export const person = loggedIn.use(async ({ ctx, next }) => {
  await demandReady(ctx)
  return next()
})

export { TRPCError }
