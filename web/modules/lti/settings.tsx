import { useQuery } from '@tanstack/react-query'
import { containers, type LtiSettings } from '../../../shared/lti.ts'
import { trpc } from '../../app/api.ts'
import { type BoundForm, FormSection, Input, Load, Select, Textarea, TextLink } from '../../ui/index.ts'

export default function LtiSettingsForm({ form: around, courseId }: { form: BoundForm; courseId: number }) {
  const form = around as BoundForm<LtiSettings>
  const choices = useQuery(trpc.lti.choices.queryOptions({ courseId }))
  return (
    <Load query={choices}>
      {(tools) => (
        <>
          <FormSection title="Tool" open>
            <div className="space-y-6">
              <Select
                label="External tool"
                required
                empty="Choose..."
                options={tools.map(({ id, name }) => ({ value: id, label: name }))}
                description={tools.length === 0 && 'This course has no tools yet. Add one with the link below, then choose it here.'}
                {...form.field('lti_tool_id')}
              />
              <p className="text-sm">
                <TextLink to={`/courses/${courseId}/lti-tools`} className="underline">
                  Add or change the tools of this course
                </TextLink>
              </p>
              <Input
                type="url"
                label="Address inside the tool"
                placeholder="https://"
                description="Leave blank to open the start page of the tool."
                maxLength={2048}
                {...form.field('url')}
              />
              <Select label="Open the tool" selectClass="max-w-md" options={{ default: 'As set for the tool', ...containers }} {...form.field('container')} />
              <Textarea label="Custom values" rows={3} description="One on each line, like chapter=3. The tool explains which ones it knows." {...form.field('custom_params')} />
            </div>
          </FormSection>
          {tools.find(({ id }) => id === form.values.lti_tool_id)?.accepts_grades && (
            <FormSection title="Grade">
              <div className="space-y-6">
                <Input type="number" min={0.01} step={0.01} inputClass="max-w-40" label="Maximum grade" {...form.field('max_points')} />
                <Input type="number" min={0} step={0.01} inputClass="max-w-40" label="Grade to pass (optional)" {...form.field('pass_points')} />
              </div>
            </FormSection>
          )}
        </>
      )}
    </Load>
  )
}
