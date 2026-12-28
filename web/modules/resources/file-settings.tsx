import { useQuery } from '@tanstack/react-query'
import { type FileSettings, fileDisplays } from '../../../shared/resources.ts'
import { trpc } from '../../app/api.ts'
import { type BoundForm, Checkbox, FileField, FileList, FormSection, Load, Select } from '../../ui/index.ts'

export default function FileSettingsForm({ form: around, courseId, activityId }: { form: BoundForm; courseId: number; activityId: number | null }) {
  const form = around as BoundForm<FileSettings>
  const known = useQuery(trpc.resources.settingsForm.queryOptions({ courseId, activityId }))
  return (
    <>
      <FormSection title="Select file" open>
        <Load query={known}>
          {({ files, maxMb }) => (
            <div className="space-y-6">
              {files.length > 0 && (
                <div className="space-y-2">
                  <p className="text-sm text-muted">Current file. Choosing another one replaces it.</p>
                  <FileList files={files} />
                </div>
              )}
              <FileField label="File" required={files.length === 0} maxMb={maxMb} {...form.field('file')} />
            </div>
          )}
        </Load>
      </FormSection>
      <FormSection title="Appearance">
        <div className="space-y-6">
          <Select label="Display" options={fileDisplays} {...form.field('display')} />
          <div className="space-y-3">
            <Checkbox label="Show size" {...form.field('show_size')} />
            <Checkbox label="Show type" {...form.field('show_type')} />
            <Checkbox label="Show upload date" {...form.field('show_date')} />
          </div>
        </div>
      </FormSection>
    </>
  )
}
