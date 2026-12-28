import { useQuery } from '@tanstack/react-query'
import type { FolderSettings } from '../../../shared/resources.ts'
import { trpc } from '../../app/api.ts'
import { type BoundForm, Checkbox, FileField, FormSection, Load, TextLink } from '../../ui/index.ts'
import { EitherOr } from './parts.tsx'

export default function FolderSettingsForm({ form: around, courseId, activityId }: { form: BoundForm; courseId: number; activityId: number | null }) {
  const form = around as BoundForm<FolderSettings>
  const known = useQuery(trpc.resources.settingsForm.queryOptions({ courseId, activityId }))
  return (
    <>
      <FormSection title="Content" open>
        <Load query={known}>
          {({ files: { length }, maxMb }) => (
            <div className="space-y-6">
              <FileField label="Add files" multiple maxMb={maxMb} {...form.field('files')} />
              {activityId === null ? (
                <p className="text-sm text-muted">After saving you can make sub-folders, and move or rename files.</p>
              ) : (
                <p>
                  {length === 0 ? 'This folder is empty.' : length === 1 ? 'One file is in this folder.' : `${length} files are in this folder.`}{' '}
                  <TextLink to={`/activities/${activityId}/files`}>Manage files and sub-folders</TextLink>
                </p>
              )}
            </div>
          )}
        </Load>
      </FormSection>
      <FormSection title="Appearance">
        <div className="space-y-6">
          <EitherOr label="Display folder contents" no="On a separate page" yes="Inline on the course page" {...form.field('inline')} />
          <div className="space-y-3">
            <Checkbox label="Show sub-folders expanded" {...form.field('show_expanded')} />
            <Checkbox label="Show download folder button" {...form.field('show_download')} />
          </div>
        </div>
      </FormSection>
    </>
  )
}
