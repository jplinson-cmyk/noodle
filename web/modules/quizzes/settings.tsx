import { Fragment } from 'react'
import { behaviours } from '../../../shared/questions.ts'
import {
  everythingShown,
  gradingMethods,
  mostBands,
  partsOfAttempt,
  type QuizSettings,
  type ReviewPart,
  type ReviewTime,
  reviewParts,
  reviewTimes,
} from '../../../shared/quizzes.ts'
import { type BoundForm, Button, Checkbox, ErrorText, FieldGroup, FormSection, Help, Input, Select, Textarea } from '../../ui/index.ts'

type SettingsForm = BoundForm<QuizSettings>
type YesNo = 'shuffle_within' | 'builds_on_last'

const upTo = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ value: from + i, label: String(from + i) }))

/** The quiz's part of the form for an activity. */
export default function QuizSettingsForm({ form: around }: { form: BoundForm }) {
  const form = around as SettingsForm
  const { values, field } = form
  const again = values.max_attempts !== 1
  const yesNo = (name: YesNo, label: string, description: string) => {
    const { value, onChange, ...bound } = field(name)
    return (
      <Select
        label={label}
        description={description}
        selectClass="max-w-40"
        options={{ no: 'No', yes: 'Yes' }}
        value={value ? 'yes' : 'no'}
        onChange={(answer: string) => onChange?.(answer === 'yes')}
        {...bound}
      />
    )
  }

  return (
    <>
      <FormSection title="Timing" open>
        <Length form={form} name="time_limit" label="Time limit" description="Leave blank for no limit. The timer starts with the attempt and cannot be paused." />
        <Select
          label="When time expires"
          options={{
            submit: 'Open attempts are submitted automatically',
            grace: 'There is a grace period to submit, but no more answers can be given',
            abandon: 'Attempts must be submitted before time expires, or they are not counted',
          }}
          {...field('time_expiry_action')}
        />
        {values.time_expiry_action === 'grace' && (
          <Length form={form} name="grace" label="Grace period to submit" description="How long after the time is up a student can still press submit." />
        )}
      </FormSection>

      <FormSection title="Grade">
        <Input
          type="number"
          min={0.01}
          step={0.01}
          inputClass="max-w-40"
          label="Maximum grade"
          description="Marks for the questions are scaled to this."
          required
          {...field('max_points')}
        />
        <Input type="number" min={0} step={0.01} inputClass="max-w-40" label="Grade to pass" {...field('pass_points')} />
        <Select label="Attempts allowed" selectClass="max-w-40" empty="Unlimited" options={upTo(1, Math.max(10, values.max_attempts ?? 0))} {...field('max_attempts')} />
        {again && <Select label="Grading method" selectClass="max-w-60" options={gradingMethods} {...field('grading_method')} />}
      </FormSection>

      <FormSection title="Layout">
        <Select
          label="New page"
          description="Used when you add questions. To change pages that exist, use Repaginate on the Questions page."
          options={[
            { value: 1, label: 'Every question' },
            ...upTo(2, Math.max(10, values.questions_per_page)).map(({ value }) => ({ value, label: `Every ${value} questions` })),
            { value: 0, label: 'Never, all questions on one page' },
          ]}
          {...field('questions_per_page')}
        />
        <Select
          label="Navigation method"
          description="With sequential, students go through the pages in order and cannot go back."
          selectClass="max-w-60"
          options={{ free: 'Free', sequential: 'Sequential' }}
          {...field('navigation')}
        />
      </FormSection>

      <FormSection title="Question behaviour">
        {yesNo('shuffle_within', 'Shuffle within questions', 'Mixes the choices of questions that allow it. To mix the questions themselves, tick Shuffle on the Questions page.')}
        <Select
          label="How questions behave"
          description={behaviours[values.behaviour].summary}
          options={Object.entries(behaviours).map(([value, { label }]) => ({ value, label }))}
          {...field('behaviour')}
          onChange={(behaviour: QuizSettings['behaviour']) => {
            form.set('behaviour', behaviour)
            // Check is no use when it shows nothing. The teacher can untick it again.
            const seesNothing = !Object.values(values.review.during).includes(true)
            if (behaviour !== 'deferred' && seesNothing) form.set('review.during', { ...everythingShown, overall: false })
          }}
        />
        {again && yesNo('builds_on_last', 'Each attempt builds on the last', 'A new attempt starts with the answers of the one before.')}
      </FormSection>

      <FormSection title="Review options">
        <ReviewOptions form={form} />
      </FormSection>

      <FormSection title="Appearance">
        <Select
          label="Show the student's picture"
          description="Shows the name and picture during the attempt and in the review, so an invigilator can check who is there."
          selectClass="max-w-60"
          options={{ none: 'No picture', small: 'Small picture', large: 'Large picture' }}
          {...field('show_user_picture')}
        />
        <Select label="Decimal places in grades" selectClass="max-w-40" options={upTo(0, 5)} {...field('decimals_grade')} />
        <Select label="Decimal places in marks for questions" selectClass="max-w-60" empty="Same as for grades" options={upTo(0, 5)} {...field('decimals_marks')} />
      </FormSection>

      <FormSection title="Extra restrictions on attempts">
        <Input
          type="password"
          autoComplete="new-password"
          maxLength={72}
          inputClass="max-w-md"
          label="Require password"
          description={values.has_password ? 'A password is set. Leave this blank to keep it.' : 'Students must type it to start an attempt.'}
          {...field('password')}
        />
        {values.has_password && <Checkbox label="Remove the password" {...field('remove_password')} />}
        <Length form={form} name="delay_first" label="Wait between the first and second attempt" description="Leave blank for no wait." />
        <Length form={form} name="delay_later" label="Wait between later attempts" description="Leave blank for no wait." />
      </FormSection>

      <FormSection title="Overall feedback">
        <Bands form={form} />
      </FormSection>
    </>
  )
}

/** A number and its unit. */
function Length({ form, name, label, description }: { form: SettingsForm; name: 'time_limit' | 'grace' | 'delay_first' | 'delay_later'; label: string; description: string }) {
  const { error, ...amount } = form.field(name)
  return (
    <FieldGroup label={label} description={description} error={error}>
      <div className="flex flex-wrap items-center gap-2">
        <Input type="number" min={1} label={label} hideLabel className="w-28" {...amount} />
        <Select label={`Unit for ${label}`} hideLabel className="w-36" options={{ minutes: 'minutes', hours: 'hours', days: 'days' }} {...form.field(`${name}_unit`)} />
      </div>
    </FieldGroup>
  )
}

const times = Object.entries(reviewTimes) as [ReviewTime, string][]
const parts = Object.entries(reviewParts) as [ReviewPart, (typeof reviewParts)[ReviewPart]][]

/** A box for every part of an attempt at every moment. */
function ReviewOptions({ form }: { form: SettingsForm }) {
  const { review, behaviour } = form.values
  const ofAttempt = partsOfAttempt as readonly ReviewPart[]
  return (
    <div className="min-w-0 space-y-3">
      <p className="text-sm text-muted">What students can see of their attempt, and when. Staff always see everything.</p>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a keyboard has to reach what scrolls sideways */}
      <section data-stacked className="relative overflow-x-auto" tabIndex={0} aria-label="Review options">
        <table className="w-full min-w-2xl text-sm">
          <thead>
            <tr className="border-b border-line align-bottom">
              <th scope="col" className="sticky start-0 z-1 bg-paper py-2 pe-3 text-start">
                <span className="sr-only">Part of the attempt</span>
              </th>
              {times.map(([when, heading]) => (
                <th key={when} scope="col" className="px-3 py-2 text-start font-semibold">
                  {heading} {when === 'immediately' && <Help>In the first 2 minutes after submitting.</Help>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {parts.map(([part, [name, meaning]]) => (
              <tr key={part} className="border-b border-line">
                <th scope="row" className="sticky start-0 z-1 bg-paper py-2 pe-3 text-start font-normal">
                  <span className="flex items-center gap-1">
                    {name} <Help label={`Help with ${name}`}>{meaning}</Help>
                  </span>
                </th>
                {times.map(([when, heading]) => (
                  <td key={when} className="px-3 py-2">
                    <Checkbox
                      hideLabel
                      label={`${name}, ${heading}`}
                      disabled={(when === 'during' && behaviour === 'deferred') || (ofAttempt.includes(part) && !review[when].attempt)}
                      value={review[when][part]}
                      onChange={(on: boolean) =>
                        // Without the attempt itself nothing of its questions can be seen.
                        form.set(`review.${when}`, {
                          ...review[when],
                          ...(part === 'attempt' && !on ? Object.fromEntries(ofAttempt.map((one) => [one, false])) : {}),
                          [part]: on,
                        })
                      }
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <p className="text-sm text-muted">The last column needs a closing date.</p>
      <ErrorText>{form.field('review').error}</ErrorText>
    </div>
  )
}

function Bands({ form }: { form: SettingsForm }) {
  const { band_texts: texts, band_bounds: bounds } = form.values
  const add = () => {
    const more = Array.from({ length: Math.min(3, mostBands - texts.length) }, () => '')
    form.set('band_texts', [...texts, ...more])
    form.set('band_bounds', [...bounds, ...more])
  }
  return (
    <>
      <p className="text-sm text-muted">
        A message for each range of grades. Write a boundary as a percentage, such as 50%, or as a grade, such as 5. Empty rows at the end are ignored.
      </p>
      <p className="font-medium">Grade boundary: 100%</p>
      {texts.map((_, row) => (
        <Fragment key={row}>
          <Textarea rows={2} label={`Feedback ${row + 1}`} {...form.field(`band_texts.${row}`)} />
          {row < texts.length - 1 && (
            <Input inputClass="max-w-32" label="Grade boundary" aria-label={`Grade boundary below feedback ${row + 1}`} {...form.field(`band_bounds.${row}`)} />
          )}
        </Fragment>
      ))}
      <p className="font-medium">Grade boundary: 0%</p>
      {texts.length < mostBands && (
        <Button icon="plus" onClick={add}>
          Add 3 more feedback fields
        </Button>
      )}
    </>
  )
}
