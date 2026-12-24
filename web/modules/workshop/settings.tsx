import { type Settings, strategyLabels } from '../../../shared/workshop.ts'
import { type BoundForm, Checkbox, DateTimeField, FormSection, Input, MarkdownField, Select } from '../../ui/index.ts'

const allowed = { off: 'Not allowed', optional: 'Allowed', required: 'Required' }

/** The workshop's part of the form for an activity. */
export default function WorkshopSettings({ form: around }: { form: BoundForm }) {
  const form = around as BoundForm<Settings>
  return (
    <>
      <FormSection title="Grading settings" open>
        <div className="space-y-6">
          <Select
            label="Grading strategy"
            description="Decides what the assessment form looks like. It cannot change once someone has assessed."
            options={strategyLabels}
            selectClass="max-w-md"
            {...form.field('strategy')}
          />
          <Input type="number" min={0.01} step={0.01} inputClass="max-w-40" label="Grade for submission" {...form.field('submission_points')} />
          <Input type="number" min={0} step={0.01} inputClass="max-w-40" label="Submission grade to pass" description="Optional." {...form.field('pass_points')} />
          <Input
            type="number"
            min={0}
            step={0.01}
            inputClass="max-w-40"
            label="Grade for assessment"
            description="For how well a student assesses others. 0 means no grade for this."
            {...form.field('assessment_points')}
          />
        </div>
      </FormSection>

      <FormSection title="Submission settings">
        <div className="space-y-6">
          <MarkdownField label="Instructions for submission" maxLength={50_000} {...form.field('submission_instructions')} />
          <Select label="Text" options={allowed} selectClass="max-w-md" {...form.field('text_mode')} />
          <Select label="File attachments" options={allowed} selectClass="max-w-md" {...form.field('files_mode')} />
          <Input type="number" min={1} max={7} inputClass="max-w-40" label="Maximum number of files" {...form.field('max_files')} />
          <DateTimeField label="Open for submissions from" {...form.field('submit_from')} />
          <Checkbox
            label="Accept late submissions"
            description="People who have not handed in anything can still do so after the deadline and during the assessment phase."
            {...form.field('late_submissions')}
          />
          <Checkbox
            label="Start the assessment phase after the deadline"
            description="The due date is the submission deadline, so set one under Dates."
            {...form.field('auto_switch')}
          />
        </div>
      </FormSection>

      <FormSection title="Assessment settings">
        <div className="space-y-6">
          <MarkdownField label="Instructions for assessment" maxLength={50_000} {...form.field('assessment_instructions')} />
          <Checkbox label="Allow self-assessment" description="Students can also be asked to assess their own work." {...form.field('self_assessment')} />
          <DateTimeField label="Open for assessment from" {...form.field('assess_from')} />
          <DateTimeField label="Deadline for assessment" {...form.field('assess_until')} />
        </div>
      </FormSection>

      <FormSection title="Workshop feedback">
        <div className="space-y-6">
          <Select
            label="Overall feedback"
            description="A comment at the end of the assessment form."
            options={{ off: 'Off', optional: 'Optional', required: 'Required' }}
            selectClass="max-w-md"
            {...form.field('feedback_mode')}
          />
          <MarkdownField label="Conclusion" description="Shown to students when the workshop is closed." rows={5} maxLength={50_000} {...form.field('conclusion')} />
        </div>
      </FormSection>

      <FormSection title="Example submissions">
        <Select
          label="Use examples"
          description="Students practise on examples you add and compare their assessment with yours."
          options={{
            off: 'Not used',
            voluntary: 'Assessing the examples is voluntary',
            before_submission: 'Must be assessed before handing in own work',
            before_assessment: 'Must be assessed before assessing others',
          }}
          selectClass="max-w-md"
          {...form.field('examples_mode')}
        />
      </FormSection>
    </>
  )
}
