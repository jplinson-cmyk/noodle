import { kindOf } from '../../../shared/files.ts'
import { displayOf, type FileSettings, fileSettings } from '../../../shared/resources.ts'
import { defineActivityType } from '../../core/activities.ts'
import type { Context, PersonContext } from '../../core/context.ts'
import { fieldErrors } from '../../core/errors.ts'
import { files } from '../../core/files.ts'
import { oneOf } from '../../core/standing.ts'
import { courseOf, keep } from './common.ts'

const defaults: FileSettings = { file: null, display: 'auto', show_size: false, show_type: false, show_date: false }

const read = async (ctx: Context, activityIds: number[]) =>
  (await ctx.db
    .selectFrom('file_resources')
    .select(['activity_id', 'display', 'show_size', 'show_type', 'show_date'])
    .where('activity_id', '=', oneOf(activityIds))
    .execute()) as ({ activity_id: number } & Omit<FileSettings, 'file'>)[]

/** The file of each of these activities, what happens when it is opened, and what the teacher chose to show about it. Without a file there is no entry. */
export async function filesIn(ctx: Context, activityIds: number[]) {
  const [settings, all] = await Promise.all([read(ctx, activityIds), files.of(ctx, 'activity', activityIds, 'content')])
  return new Map(
    all.map((file) => {
      const own = settings.find((row) => row.activity_id === file.attachable_id) ?? defaults
      const view = files.view(file)
      const facts = own.show_type || own.show_size || own.show_date
      return [
        file.attachable_id,
        {
          file: view,
          display: displayOf(own.display, kindOf(file.mime)),
          facts: facts ? { type: own.show_type ? view.type : null, size: own.show_size ? view.size : null, uploadedAt: own.show_date ? file.created_at : null } : null,
        },
      ]
    }),
  )
}

async function settingsOf(ctx: Context, activityId: number): Promise<Omit<FileSettings, 'file'>> {
  const { file: _, ...plain } = defaults
  const [{ activity_id, ...own } = { ...plain, activity_id: activityId }] = await read(ctx, [activityId])
  return own
}

export const fileType = defineActivityType<FileSettings>({
  key: 'file',
  label: 'File',
  description: 'A document, image or recording to open or download.',
  icon: 'paper-clip',
  category: 'resource',
  defaults,
  settings: fileSettings,
  load: async (ctx, { id }) => ({ ...defaults, ...(await settingsOf(ctx, id)) }),
  async save(ctx, activity, { file, ...settings }) {
    const old = await files.of(ctx, 'activity', activity.id, 'content')
    if (file) {
      await files.store(ctx as PersonContext, { to: ['activity', activity.id], collection: 'content', upload: file, course: await courseOf(ctx, activity), field: 'settings.file' })
      await files.remove(ctx, ...old)
    } else if (old.length === 0) fieldErrors({ 'settings.file': 'Choose a file.' })
    await keep(ctx, 'file_resources', activity.id, settings)
  },
  // Not by save(): an activity that lost its file would hold up the copy of a whole course.
  async duplicate(ctx, from, to) {
    for (const file of await files.of(ctx, 'activity', from.id, 'content')) await files.copy(ctx, file, ['activity', to.id])
    await keep(ctx, 'file_resources', to.id, await settingsOf(ctx, from.id))
  },
  async opensDirectly(ctx, ids) {
    return new Map([...(await filesIn(ctx, ids))].flatMap(([id, { display }]) => (display === 'embed' ? [] : [[id, { newTab: display === 'popup' }] as const])))
  },
})
