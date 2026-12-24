import { TRPCError } from '@trpc/server'

/** What is wrong with a form: field name => message. The browser shows each one under its field. */
export class FieldErrors extends Error {
  fields: Record<string, string>
  constructor(fields: Record<string, string>) {
    super(Object.values(fields)[0] ?? 'Something in the form is not right.')
    this.fields = fields
  }
}

/** 400, shown under the fields: fieldErrors({ title: 'This title is used already.' }) */
export function fieldErrors(fields: Record<string, string>): never {
  const cause = new FieldErrors(fields)
  throw new TRPCError({ code: 'BAD_REQUEST', message: cause.message, cause })
}

/** 403: the person may see it, but may not do this. */
export function refuse(message = 'You are not allowed to do this.'): never {
  throw new TRPCError({ code: 'FORBIDDEN', message })
}

/** 404: it does not exist, or the person may not know that it exists. */
export function missing(message = 'This page could not be found.'): never {
  throw new TRPCError({ code: 'NOT_FOUND', message })
}

/** 409: it cannot be done as things are now, such as a second start of the same thing. */
export function conflict(message: string): never {
  throw new TRPCError({ code: 'CONFLICT', message })
}

/** For the first row of a query: found(row) is the row, or a 404. */
export function found<Row>(row: Row | null | undefined): Row {
  return row ?? missing()
}
