import { cellOf, isFile, type RecordField } from '../../../shared/records.ts'
import type { Context } from '../../core/context.ts'
import { oneOf } from '../../core/standing.ts'

/** What one person wrote in databases, for the copy of their own data. Their files lie beside it. */
export async function ownData({ db }: Context, userId: number): Promise<Record<string, unknown>> {
  const records = await db
    .selectFrom('records')
    .innerJoin('activities', 'activities.id', 'records.activity_id')
    .select(['records.id', 'activities.title', 'activities.deleted_at', 'records.created_at'])
    .where('user_id', '=', userId)
    .orderBy('records.id')
    .execute()
  const ids = records.map((record) => record.id)
  const [values, files, comments] = await Promise.all([
    db
      .selectFrom('record_values')
      .innerJoin('record_fields', 'record_fields.id', 'record_values.record_field_id')
      .select(['record_id', 'record_fields.type', 'record_fields.name', 'value'])
      .where('record_id', '=', oneOf(ids))
      .orderBy('position')
      .orderBy('record_fields.id')
      .execute(),
    db.selectFrom('files').select(['id', 'name']).where('attachable_type', '=', 'record').where('attachable_id', '=', oneOf(ids)).execute(),
    db.selectFrom('record_comments').select(['created_at', 'body']).where('user_id', '=', userId).orderBy('id').execute(),
  ])
  const answersOf = Map.groupBy(values, (value) => value.record_id)
  const names = new Map(files.map((file) => [String(file.id), file.name]))

  return {
    database_entries: records.map((record) => ({
      database: record.deleted_at ? null : record.title,
      written_at: record.created_at,
      values: (answersOf.get(record.id) ?? []).map(({ type, name, value }) => {
        const field = { type } as RecordField
        return { field: name, value: isFile(field) ? (names.get(value) ?? null) : cellOf(field, value) }
      }),
    })),
    database_comments: comments,
  }
}
