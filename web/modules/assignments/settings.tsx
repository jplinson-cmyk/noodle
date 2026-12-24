import { useQuery } from '@tanstack/react-query'
import { GRADING_METHODS } from '../../../shared/advanced-grading.ts'
import type { AssignmentSettings } from '../../../shared/assignments.ts'
import { trpc } from '../../app/api.ts'
import { Alert, type BoundForm, Checkbox, CheckboxGroup, DateTimeField, FileField, FormSection, Input, Load, Select } from '../../ui/index.ts'

type YesNo = { [Key in keyof AssignmentSettings]: AssignmentSettings[Key] extends boolean ? Key : never }[keyof AssignmentSettings]

/** The assignment's part of the form for an activity. */
export default function AssignmentFields({ form: around, courseId, activityId }: { form: BoundForm; courseId: number; activityId: number | null }) {
  const { values, field } = around as BoundForm<AssignmentSettings>
  const query = useQuery(trpc.assignments.settingsForm.queryOptions({ courseId, activityId }))
  const yesNo = (name: YesNo, label: string, disabled?: boolean) => {
    const { value, onChange, ...bound } = field(name)
    return (
      <Select
        label={label}
        disabled={disabled}
        selectClass="max-w-40"
        options={{ no: 'No', yes: 'Yes' }}
        value={value ? 'yes' : 'no'}
        onChange={(answer: string) => onChange?.(answer === 'yes')}
        {...bound}
      />
    )
  }
  return (
    <Load query={query}>
      {({ files, scales, categories, maxMb, isUsed }) => (
        <>
          <FormSection title="Submission types" open>
            <div className="space-y-6">
              <Checkbox label="Online text" {...field('accepts_text')} />
              <Checkbox label="File submissions" {...field('accepts_files')} />
              {values.accepts_text && <Input type="number" min={1} inputClass="max-w-40" label="Word limit" placeholder="No limit" {...field('word_limit')} />}
              {values.accepts_files && (
                <>
                  <Input type="number" min={1} max={20} inputClass="max-w-40" label="Maximum number of files" {...field('max_files')} />
                  <Input type="number" min={1} inputClass="max-w-60" label="Maximum size of a file (MB)" placeholder={`Site limit: ${maxMb} MB`} {...field('max_file_mb')} />
                  <Input
                    label="Accepted file types"
                    placeholder="Any allowed type"
                    description="Endings with commas between them, for example: pdf, docx"
                    maxLength={200}
                    {...field('file_types')}
                  />
                </>
              )}
              {!values.accepts_text && !values.accepts_files && (
                <Alert>With both off, students hand in nothing here. Use this for work done on paper or in class that you mark in Noodle.</Alert>
              )}
            </div>
          </FormSection>

          <FormSection title="Additional files">
            <div className="space-y-6">
              {files.length > 0 && (
                <CheckboxGroup label="Files that are there now" options={files.map(({ id, name }) => ({ value: id, label: `Remove ${name}` }))} {...field('remove_files')} />
              )}
              <FileField
                multiple
                max={10}
                maxMb={maxMb}
                label="Files for students"
                description="For example a template or a reading. Shown under the description."
                {...field('extra_files')}
              />
            </div>
          </FormSection>

          <FormSection title="Feedback types">
            <div className="space-y-4">
              <Checkbox label="Feedback comments" {...field('feedback_comments')} />
              <Checkbox label="Feedback files" {...field('feedback_files')} />
              <Checkbox label="Offline grading worksheet" {...field('offline_worksheet')} />
            </div>
          </FormSection>

          <FormSection title="Submission settings">
            <div className="space-y-6">
              {yesNo('require_submit', 'Students must press "Submit assignment"')}
              {yesNo('require_statement', 'Students must accept the submission statement')}
              <Input type="number" min={1} max={30} inputClass="max-w-40" label="Maximum attempts" placeholder="Unlimited" {...field('max_attempts')} />
              <Select
                label="Another attempt starts"
                selectClass="max-w-md"
                options={{ manual: 'When staff allow it', until_pass: 'Automatically, until the student passes' }}
                {...field('reopen')}
              />
            </div>
          </FormSection>

          <FormSection title="Group submission settings">
            <div className="space-y-6">
              {yesNo('team_submission', 'Students submit in groups', isUsed)}
              {values.team_submission && yesNo('team_require_group', 'Only students in a group may submit')}
              {values.team_submission && yesNo('team_all_submit', 'Every member must submit')}
            </div>
          </FormSection>

          <FormSection title="Notifications">
            <div className="space-y-6">
              {yesNo('notify_graders', 'Tell markers about every submission')}
              {yesNo('notify_late', 'Tell markers about late submissions')}
              {yesNo('notify_students', 'Tell students when their mark is ready')}
              <DateTimeField label="Remind me to grade by" {...field('remind_at')} />
            </div>
          </FormSection>

          <FormSection title="Grade">
            <div className="space-y-6">
              <Select label="Grade type" selectClass="max-w-md" options={{ value: 'Points', scale: 'Scale', none: 'None' }} {...field('grade_type')} />
              {values.grade_type === 'scale' && (
                <Select label="Scale" selectClass="max-w-md" empty="Choose a scale" options={scales.map(({ id, name }) => ({ value: id, label: name }))} {...field('scale_id')} />
              )}
              {values.grade_type === 'value' && (
                <>
                  <Input type="number" min={0.01} step={0.01} inputClass="max-w-40" label="Maximum grade" {...field('max_points')} />
                  <Input type="number" min={0} step={0.01} inputClass="max-w-40" label="Grade to pass" {...field('pass_points')} />
                  <Select
                    label="Grading method"
                    selectClass="max-w-md"
                    description="For a rubric or a marking guide, save first. Then define it under Advanced grading."
                    options={GRADING_METHODS}
                    {...field('grading_method')}
                  />
                </>
              )}
              {values.grade_type !== 'none' && (
                <Select
                  label="Grade category"
                  selectClass="max-w-md"
                  empty="No category"
                  options={categories.map(({ id, name }) => ({ value: id, label: name }))}
                  {...field('category_id')}
                />
              )}
              {isUsed && <Alert>Work has been handed in, so anonymous submissions, the marking workflow and group submission can no longer change.</Alert>}
              {yesNo('blind', 'Anonymous submissions', isUsed)}
              {yesNo('hide_grader', "Hide the marker's name from students")}
              {yesNo('workflow', 'Use marking workflow', isUsed)}
              {values.workflow && yesNo('allocation', 'Use marking allocation')}
            </div>
          </FormSection>
        </>
      )}
    </Load>
  )
}
