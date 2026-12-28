import { media } from '../../../shared/files.ts'
import { type LabelSettings, labelSettings } from '../../../shared/resources.ts'
import { type Activity, defineActivityType } from '../../core/activities.ts'
import { bodyImages } from '../../core/body-images.ts'
import type { Context, PersonContext } from '../../core/context.ts'
import { fieldErrors } from '../../core/errors.ts'
import { files } from '../../core/files.ts'
import { courseOf } from './common.ts'

const defaults: LabelSettings = { image: null, image_alt: '', media: null, remove_media: false }

const write = (ctx: Context, { id }: Activity, intro: string | null) =>
  ctx.db
    .updateTable('activities')
    .set({ intro: intro || null })
    .where('id', '=', id)
    .execute()

/** Has no page of its own: its text, which is the intro of the activity, and its recording are printed on the course page. */
export const labelType = defineActivityType<LabelSettings>({
  key: 'label',
  label: 'Text and media area',
  description: 'Text, pictures, sound or video shown directly on the course page.',
  icon: 'bars-3-bottom-left',
  category: 'resource',
  completionRules: ['none', 'manual'],
  showsInline: true,
  defaults,
  settings: labelSettings,
  load: async () => defaults,
  async save(ctx, activity, settings) {
    const { id } = activity
    const recordings = await files.of(ctx, 'activity', id, 'media')
    const keepsRecording = recordings.length > 0 && !settings.remove_media
    if (!activity.intro?.trim() && !settings.image && !settings.media && !keepsRecording) fieldErrors({ intro: 'Write some text, or add a picture or recording.' })

    const body = settings.image
      ? await bodyImages.append(ctx as PersonContext, ['activity', id], activity.intro ?? '', { upload: settings.image, alt: settings.image_alt, field: 'settings.image' })
      : (activity.intro ?? '').trim()
    await write(ctx, activity, body)
    await bodyImages.prune(ctx, ['activity', id], body)

    if (settings.media) {
      const course = await courseOf(ctx, activity)
      await files.store(ctx as PersonContext, { to: ['activity', id], collection: 'media', upload: settings.media, only: media, course, field: 'settings.media' })
    }
    if (settings.media || settings.remove_media) await files.remove(ctx, ...recordings)
  },
  async duplicate(ctx, from, to) {
    for (const file of await files.of(ctx, 'activity', from.id, 'media')) await files.copy(ctx, file, ['activity', to.id])
    if (from.intro) await write(ctx, to, await bodyImages.copy(ctx, ['activity', from.id], ['activity', to.id], from.intro))
  },
})
