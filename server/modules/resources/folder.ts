import { endingAt, type FolderSettings, folderSettings } from '../../../shared/resources.ts'
import { type Activity, defineActivityType } from '../../core/activities.ts'
import type { Context, PersonContext } from '../../core/context.ts'
import { type FileRow, files } from '../../core/files.ts'
import { oneOf } from '../../core/standing.ts'
import { courseOf, keep } from './common.ts'

const defaults: FolderSettings = { files: [], inline: false, show_expanded: true, show_download: true }

/** The settings of the folders among these activities. */
export const foldersIn = (ctx: Context, activityIds: number[]) =>
  ctx.db.selectFrom('folders').select(['activity_id', 'inline', 'show_expanded', 'show_download']).where('activity_id', '=', oneOf(activityIds)).execute()

export async function settingsOf(ctx: Context, activityId: number): Promise<Omit<FolderSettings, 'files'>> {
  const { files: _, ...plain } = defaults
  const [{ activity_id, ...own } = { ...plain, activity_id: activityId }] = await foldersIn(ctx, [activityId])
  return own
}

const natural = new Intl.Collator('en', { numeric: true })
const whole = ({ folder, name }: FileRow) => `${folder ?? ''}/${name}`
/** The files of one or more folders, in the order people read them. Sub-folders exist only as the path on each file. */
export const filesInside = async (ctx: Context, activityIds: number[]): Promise<FileRow[]> =>
  (await files.of(ctx, 'activity', activityIds, 'folder')).sort((one, other) => natural.compare(whole(one), whole(other)))

export const viewOf = (file: FileRow) => ({ ...files.view(file), folder: file.folder, addedAt: file.created_at })

export async function addFiles(ctx: PersonContext, activity: Activity, uploads: string[], folder: string | null, field: string): Promise<void> {
  const course = await courseOf(ctx, activity)
  for (const upload of uploads) {
    const file = await files.store(ctx, { to: ['activity', activity.id], collection: 'folder', folder, upload, course, field })
    await place(ctx, file, folder, file.name)
  }
}

/** Moves or renames. A name already used there gets a number, so that nothing is replaced by accident. */
export async function place(ctx: Context, file: FileRow, folder: string | null, name: string): Promise<void> {
  const beside = (await files.of(ctx, 'activity', file.attachable_id, 'folder')).filter((other) => other.id !== file.id && other.folder === folder)
  const taken = new Set(beside.map((other) => other.name.toLowerCase()))
  const [stem, ending] = [name.slice(0, endingAt(name)), name.slice(endingAt(name))]
  let free = name
  for (let number = 2; taken.has(free.toLowerCase()); number++) free = `${stem.slice(0, 230)} (${number})${ending}`
  await ctx.db.updateTable('files').set({ folder, name: free, updated_at: new Date() }).where('id', '=', file.id).execute()
}

export const folderType = defineActivityType<FolderSettings>({
  key: 'folder',
  label: 'Folder',
  description: 'Several files together under one name.',
  icon: 'folder',
  category: 'resource',
  defaults,
  settings: folderSettings,
  load: async (ctx, { id }) => ({ ...defaults, ...(await settingsOf(ctx, id)) }),
  async save(ctx, activity, { files: uploads, ...settings }) {
    // Only somebody who sent files has some to add, so this is a person.
    if (uploads.length > 0) await addFiles(ctx as PersonContext, activity, uploads, null, 'settings.files')
    await keep(ctx, 'folders', activity.id, settings)
  },
  async duplicate(ctx, from, to) {
    for (const file of await files.of(ctx, 'activity', from.id, 'folder')) await files.copy(ctx, file, ['activity', to.id])
    await keep(ctx, 'folders', to.id, await settingsOf(ctx, from.id))
  },
})
