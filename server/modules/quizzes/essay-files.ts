import { endingOf } from '../../../shared/files.ts'
import { type AnswerFile, maxFiles, type Question, type Response } from '../../../shared/questions.ts'
import type { Context, PersonContext } from '../../core/context.ts'
import { fieldErrors, found } from '../../core/errors.ts'
import { type FileRow, files } from '../../core/files.ts'
import { change, mustBeOpen } from './answers.ts'
import { type Attempt, activityOf } from './rows.ts'

/**
 * Files a student adds to an essay. They hang on the attempt, and `files` in the response of the answer lists them, so
 * reviews and reports need no extra query.
 */

/** Without the host, so text that holds it survives a move to another domain. */
export const fileUrl = (id: number): string => `/quiz-files/${id}`

const listed = ({ id, name, size }: FileRow): AnswerFile => ({ id, name, size })

/** uploads: what POST /api/upload gave back for each file. */
export const addFiles = (ctx: PersonContext, attemptId: number, answerId: number, uploads: string[]): Promise<void> =>
  change(ctx, attemptId, answerId, async (own, answer, attempt) => {
    mustBeOpen(answer)
    const { question, response } = answer
    const before = response?.files ?? []
    const most = maxFiles(question)
    if (before.length + uploads.length > most) {
      fieldErrors({ uploads: most === 0 ? 'This question takes no files.' : most === 1 ? 'You can add 1 file.' : `You can add up to ${most} files.` })
    }
    const { course_id } = await activityOf(own, attempt.activity_id)
    const course = found(await own.db.selectFrom('courses').select('max_upload_mb').where('id', '=', course_id).executeTakeFirst())
    const added: AnswerFile[] = []
    for (const upload of uploads) {
      const file = await files.store({ ...ctx, db: own.db }, { to: ['quiz_attempt', attemptId], collection: 'work', upload, course })
      fitsQuestion(question, file)
      added.push(listed(file))
    }
    return { response: { text: '', ...response, files: [...before, ...added] } }
  })

function fitsQuestion({ file_types: types = [], max_file_mb: megabytes }: Question, { name, size }: FileRow): void {
  if (types.length > 0 && !types.includes(endingOf(name))) fieldErrors({ uploads: `${name} cannot be used here. This question takes: ${types.join(', ')}.` })
  if (megabytes && size > megabytes * 1024 ** 2) fieldErrors({ uploads: `${name} is too large. The limit is ${megabytes} MB.` })
}

export const removeFile = (ctx: Context, attemptId: number, answerId: number, fileId: number): Promise<void> =>
  change(ctx, attemptId, answerId, async (ctx, answer) => {
    mustBeOpen(answer)
    const before = answer.response?.files ?? []
    const file = found((await files.of(ctx, 'quiz_attempt', attemptId)).find((one) => one.id === fileId && before.some((listed) => listed.id === one.id)))
    await files.remove(ctx, file)
    const left = before.filter((one) => one.id !== fileId)
    const response = { ...answer.response, files: left }
    return { response: left.length > 0 || response.text ? response : null }
  })

/** The same answers with their own copies of the files, for an attempt that builds on the last one. */
export async function copyFiles(ctx: Context, to: Attempt, responses: (Response | null)[]): Promise<(Response | null)[]> {
  const wanted = responses.flatMap((response) => response?.files?.map((file) => file.id) ?? [])
  if (wanted.length === 0) return responses
  // Only the student's own: an answer restored from a backup can hold ids that belong to someone else here.
  const own = await ctx.db
    .selectFrom('files')
    .selectAll()
    .where('id', 'in', wanted)
    .where('attachable_type', '=', 'quiz_attempt')
    .where('attachable_id', 'in', (eb) => eb.selectFrom('quiz_attempts').select('id').where('user_id', '=', to.user_id))
    .execute()
  const copies = new Map<number, FileRow>()
  for (const file of own) copies.set(file.id, await files.copy(ctx, file, ['quiz_attempt', to.id]))

  return responses.map((response) => {
    if (!response?.files?.length) return response
    const kept = response.files.flatMap(({ id }) => copies.get(id) ?? [])
    // With the bracket that ends a link, so that file 1 is not found inside file 12.
    const text = (response.text ?? '').replace(/\/quiz-files\/(\d+)\)/g, (link, id) => (copies.has(Number(id)) ? `${fileUrl(copies.get(Number(id))?.id ?? 0)})` : link))
    return kept.length === 0 && text === '' ? null : { ...response, text, files: kept.map(listed) }
  })
}
