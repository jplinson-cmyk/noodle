import { useQuery } from '@tanstack/react-query'
import type { LabelSettings } from '../../../shared/resources.ts'
import { trpc } from '../../app/api.ts'
import { type BoundForm, Checkbox, FileField, FileList, FormSection, Load } from '../../ui/index.ts'
import { ImageFields } from './image-fields.tsx'

export default function LabelSettingsForm({ form: around, courseId, activityId }: { form: BoundForm; courseId: number; activityId: number | null }) {
  const form = around as BoundForm<LabelSettings>
  const known = useQuery(trpc.resources.settingsForm.queryOptions({ courseId, activityId }))
  return (
    <FormSection title="Media" open>
      <div className="space-y-6">
        <p className="text-sm text-muted">Shown on the course page, under the text above.</p>
        <ImageFields form={around} />
        <Load query={known}>
          {({ files, maxMb }) => (
            <>
              {files.length > 0 && (
                <div className="space-y-3">
                  <FileList files={files} />
                  <Checkbox label="Remove this recording" {...form.field('remove_media')} />
                </div>
              )}
              <FileField label="Sound or video (optional)" accept=".mp3,.m4a,.wav,.ogg,.mp4,.webm,.mov" maxMb={maxMb} {...form.field('media')} />
            </>
          )}
        </Load>
      </div>
    </FormSection>
  )
}
