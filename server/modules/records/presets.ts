import { readFile } from 'node:fs/promises'
import type { FastifyReply } from 'fastify'
import { mostFields } from '../../../shared/records.ts'
import { type Preset, presetContent, presetFormat } from '../../../shared/records-presets.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors } from '../../core/errors.ts'
import { disposition, onDisk, opened } from '../../core/files.ts'
import { cleanAll, ofFile, slug } from '../../core/text.ts'
import { openToTeacher } from './database.ts'
import { addFields, tooMany } from './fields.ts'

/** The fields and layouts of a database as a file for another one. */
export async function sendPreset(ctx: Context, activityId: number, reply: FastifyReply): Promise<FastifyReply> {
  const { activity, set, fields } = await openToTeacher(ctx, activityId)
  const preset = {
    format: presetFormat,
    fields: fields.map(({ type, name, description, is_required, choices }) => ({ type, name, description, is_required, choices })),
    list_template: set.list_template,
    single_template: set.single_template,
  }
  return reply
    .type('application/json')
    .header('Content-Disposition', disposition(`${slug(activity.title) || 'database'}-preset.json`))
    .header('Cache-Control', 'private, no-store')
    .send(JSON.stringify(preset, null, 2))
}

export async function readPreset(ctx: PersonContext, upload: string): Promise<Preset> {
  const { path } = await opened(ctx, upload, { only: ['json'], maxKb: 500, field: 'preset' })
  let content: unknown = null
  try {
    content = cleanAll(JSON.parse(ofFile(await readFile(onDisk(path)))))
  } catch {
    // Not JSON, so no preset either.
  }
  if ((content as { format?: unknown } | null)?.format !== presetFormat) fieldErrors({ preset: 'This is not a preset file saved from a Noodle Database.' })
  const { data, error } = presetContent.safeParse(content)
  return data ?? fieldErrors({ preset: `The preset cannot be used: ${error?.issues[0]?.message}` })
}

/** Adds the fields that are missing. Fields with the same name, and all entries, stay as they are. Answers with the number of new fields. */
export const applyPreset = (ctx: Context, activityId: number, { fields, list_template, single_template }: Preset): Promise<number> =>
  inTransaction(ctx, async (ctx) => {
    const place = await openToTeacher(ctx, activityId, true)
    const names = new Set(place.fields.map((field) => field.name.toLowerCase()))
    const added = fields.filter(({ name }) => !names.has(name.toLowerCase()) && names.add(name.toLowerCase()))
    if (names.size > mostFields) fieldErrors({ preset: tooMany })
    await addFields(ctx, activityId, added)
    await ctx.db
      .updateTable('record_sets')
      .set({ ...(list_template !== null && { list_template }), ...(single_template !== null && { single_template }), updated_at: new Date() })
      .where('activity_id', '=', activityId)
      .execute()
    return added.length
  })
