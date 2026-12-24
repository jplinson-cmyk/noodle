import { useQuery } from '@tanstack/react-query'
import { allowed } from '../../../shared/files.ts'
import { afterCorrect, type LessonSettings, retakeGradings } from '../../../shared/lesson.ts'
import { trpc } from '../../app/api.ts'
import { type BoundForm, Checkbox, FileField, FormSection, Input, Load, Select } from '../../ui/index.ts'

const tries = [{ value: 0, label: 'No limit' }, ...Array.from({ length: 10 }, (_, i) => ({ value: i + 1, label: String(i + 1) }))]

/** The lesson's part of the form for an activity. */
export default function LessonSettingsForm({ form: around, courseId, activityId }: { form: BoundForm; courseId: number; activityId: number | null }) {
  const form = around as BoundForm<LessonSettings>
  const known = useQuery(trpc.lesson.settingsForm.queryOptions({ courseId, activityId }))
  return (
    <>
      <FormSection title="Appearance" open>
        <Load query={known}>
          {({ media, maxMb, activities }) => (
            <div className="space-y-6">
              <FileField
                label="Linked media"
                description={`A sound, film, picture or document that students can open on every page. Up to ${maxMb} MB.`}
                accept={allowed.map((ending) => `.${ending}`).join()}
                maxMb={maxMb}
                {...form.field('media')}
              />
              {media && (
                <>
                  <p className="text-sm wrap-anywhere text-muted">Now: {media}. A new file replaces it.</p>
                  <Checkbox label="Remove this file" {...form.field('removes_media')} />
                </>
              )}
              <Checkbox label="Show a progress bar" {...form.field('shows_progress')} />
              <Checkbox label="Show the score so far" {...form.field('shows_score')} />
              <Checkbox label="Show a menu of the content pages" {...form.field('shows_menu')} />
              <Input
                type="number"
                min={0}
                max={100}
                inputClass="max-w-40"
                label="Percent needed to see the menu"
                description="0 shows it to everyone. Otherwise a student sees it after an attempt with at least this score."
                {...form.field('menu_min_percent')}
              />
              <Select
                label="Next activity"
                description="A button at the end of the lesson leads there."
                empty="None"
                options={activities}
                selectClass="max-w-md"
                {...form.field('next_activity_id')}
              />
            </div>
          )}
        </Load>
      </FormSection>

      <FormSection title="Time and access">
        <div className="space-y-6">
          <Input
            type="number"
            min={1}
            max={10_080}
            inputClass="max-w-40"
            label="Time limit in minutes"
            description="Leave blank for no limit. The clock starts when the student starts."
            {...form.field('time_limit_minutes')}
          />
          <Checkbox label="Ask for a password" {...form.field('requires_password')} />
          {form.values.requires_password && (
            <Input
              type="password"
              autoComplete="new-password"
              maxLength={100}
              inputClass="max-w-md"
              label="Password"
              description={activityId === null ? undefined : 'Leave blank to keep the password that is set.'}
              {...form.field('password')}
            />
          )}
        </div>
      </FormSection>

      <FormSection title="Going through the lesson">
        <div className="space-y-6">
          <Checkbox label="Students can look back at their answers" {...form.field('allows_review')} />
          <Checkbox label="Offer to try a question again after a wrong answer" description="Only works with more than one try for each question." {...form.field('offers_retry')} />
          <Select label="Tries for each question" options={tries} selectClass="max-w-md" {...form.field('max_tries')} />
          <Checkbox label="Say if an answer is right or wrong" description="For answers without feedback of their own." {...form.field('default_feedback')} />
          <Select label="After a right answer" options={afterCorrect} selectClass="max-w-md" {...form.field('after_correct')} />
          <Input
            type="number"
            min={0}
            max={100}
            inputClass="max-w-40"
            label="Questions to show"
            description="Only for the last two choices above. 0 shows them all."
            {...form.field('pages_to_show')}
          />
        </div>
      </FormSection>

      <FormSection title="Grade">
        <div className="space-y-6">
          <Input type="number" min={0} step="any" inputClass="max-w-40" label="Maximum grade" {...form.field('max_points')} />
          <Input type="number" min={0} step="any" inputClass="max-w-40" label="Grade to pass (optional)" {...form.field('pass_points')} />
          <Checkbox label="Practice lesson" description="No grade goes to the gradebook." {...form.field('is_practice')} />
          <Checkbox label="Use the points of each answer" description="Off: every right answer counts 1." {...form.field('custom_scoring')} />
          <Checkbox label="Students can take the lesson again" {...form.field('allows_retakes')} />
          <Select label="Grade of several attempts" options={retakeGradings} selectClass="max-w-md" {...form.field('retake_grading')} />
          <Input
            type="number"
            min={0}
            max={100}
            inputClass="max-w-40"
            label="Least number of questions"
            description="A student who answers fewer loses points for the missing ones."
            {...form.field('min_questions')}
          />
        </div>
      </FormSection>
    </>
  )
}
