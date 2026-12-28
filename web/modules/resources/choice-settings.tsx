import { type ChoiceSettings, choiceLayouts, choiceResults, emptyOption, mostOptions } from '../../../shared/resources.ts'
import { type BoundForm, Button, Checkbox, cx, FieldGroup, FormSection, Input, Select } from '../../ui/index.ts'
import { EitherOr } from './parts.tsx'

export default function ChoiceSettingsForm({ form: around }: { form: BoundForm }) {
  const form = around as BoundForm<ChoiceSettings>
  const { options, limit_answers } = form.values
  return (
    <>
      <FormSection title="Options" open>
        <div className="space-y-6">
          <p className="text-sm text-muted">Write the question in the description above. Leave a row empty to skip it.</p>
          <div className="space-y-3">
            <Checkbox label="Allow choice to be updated" {...form.field('allow_update')} />
            <Checkbox label="Allow more than one choice to be selected" {...form.field('multiple')} />
            <Checkbox
              label="Limit the number of responses allowed"
              description="With separate or visible groups, each group has the full limit for itself."
              {...form.field('limit_answers')}
            />
          </div>
          <FieldGroup label="Options" hideLabel error={form.errors.options}>
            <div className="space-y-4">
              {options.map((_, i) => (
                // Rows only come at the end, so the place tells them apart.
                <div key={i} className={cx('grid items-start gap-x-4 gap-y-2', limit_answers && 'sm:grid-cols-[1fr_auto]')}>
                  <Input label={`Option ${i + 1}`} maxLength={500} {...form.field(`options.${i}.text`)} />
                  {limit_answers && (
                    <Input
                      type="number"
                      min={0}
                      max={100_000}
                      className="sm:w-32"
                      label={`Limit ${i + 1}`}
                      description="0 means no limit"
                      {...form.field(`options.${i}.max_answers`)}
                    />
                  )}
                </div>
              ))}
            </div>
            {options.length < mostOptions && (
              <Button
                size="sm"
                icon="plus"
                className="mt-2 self-start"
                onClick={() => form.set('options', [...options, emptyOption, emptyOption, emptyOption].slice(0, mostOptions))}
              >
                Add 3 more options
              </Button>
            )}
          </FieldGroup>
        </div>
      </FormSection>
      <FormSection title="Display and results">
        <div className="space-y-6">
          <Select label="Display mode for the options" options={choiceLayouts} {...form.field('layout')} />
          <Select label="Publish results" options={choiceResults} {...form.field('publish')} />
          <EitherOr
            label="Privacy of results"
            no="Publish anonymous results, do not show student names"
            yes="Publish full results, showing names and their choices"
            {...form.field('show_names')}
          />
          <div className="space-y-3">
            <Checkbox label="Show column for unanswered" {...form.field('show_unanswered')} />
            <Checkbox label="Include responses from people who left the course" {...form.field('include_inactive')} />
          </div>
        </div>
      </FormSection>
    </>
  )
}
