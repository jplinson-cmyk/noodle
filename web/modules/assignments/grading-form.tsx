import { useMutation, useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { GRADING_METHODS, guideSchema, rubricSchema } from '../../../shared/advanced-grading.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import {
  Alert,
  Badge,
  type BoundForm,
  Button,
  Card,
  Checkbox,
  ErrorText,
  Form,
  Input,
  MarkdownField,
  Select,
  StickyFooter,
  Submit,
  Textarea,
  toast,
  useForm,
} from '../../ui/index.ts'

type Page = Answer['assignments']['gradingForm']
type Level = { id: number | null; points: number | null; body: string }
type Criterion = { id: number | null; title: string; student_text: string | null; marker_text: string | null; max_points: number | null; levels: Level[] }

/** Where a teacher chooses how work is marked, and writes the rubric or the marking guide. */
export default function GradingFormPage() {
  const activityId = useNumber('activity')
  const page = useQuery(trpc.assignments.gradingForm.queryOptions({ activityId }))
  const setMethod = useMutation(trpc.assignments.setMethod.mutationOptions({ ...told, onSuccess: () => toast('Grading method changed.', 'success') }))
  const refresh = async () => (await page.refetch()).data
  return (
    <ActivityPage activityId={activityId} query={page} heading="Advanced grading">
      {(data) => (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-4">
            <Select
              className="w-64"
              label="Grading method"
              options={GRADING_METHODS}
              disabled={setMethod.isPending}
              value={data.method}
              onChange={(method: Page['method']) => setMethod.mutate({ activityId, method })}
            />
            {data.method !== 'simple' && (
              <Badge className="mb-2" tone={data.status === 'ready' ? 'success' : 'neutral'}>
                {data.status === 'ready' ? 'Ready for use' : data.status === 'draft' ? 'Draft' : 'Not defined yet'}
              </Badge>
            )}
          </div>
          {data.isUsed && (
            <Alert tone="warning">Work has been graded with this. You can change texts, but grades already given stay as they are until somebody grades the work again.</Alert>
          )}
          {data.method === 'simple' && <Alert>Markers type one grade. Choose a rubric or a marking guide to grade by criteria.</Alert>}
          {data.method === 'rubric' && <Rubric activityId={activityId} data={data} refresh={refresh} />}
          {data.method === 'guide' && <Guide activityId={activityId} data={data} refresh={refresh} />}
        </div>
      )}
    </ActivityPage>
  )
}

const newCriterion = (method: Page['method']): Criterion => ({
  id: null,
  title: '',
  student_text: '',
  marker_text: '',
  max_points: null,
  levels: method === 'rubric' ? [0, 1, 2].map((points) => ({ id: null, points, body: '' })) : [],
})

/** never: a number that is not filled in yet is null, which the schema does not allow. Saving says so at the field. */
const valuesOf = ({ method, form }: Page) => ({ ...form, status: 'ready', criteria: form.criteria.length > 0 ? form.criteria : [newCriterion(method)] }) as never

/** shortcut: goes when the score in shared/advanced-grading.ts has words of its own for a number that is not filled in. */
const inWords = <Schema extends z.ZodType>(schema: Schema) =>
  z.custom<z.input<Schema>>().superRefine((values, ctx) => {
    const { error } = schema.safeParse(values, { error: ({ code, expected }) => (code === 'invalid_type' && expected === 'number' ? 'Enter a number.' : undefined) })
    for (const { path, message } of error?.issues ?? []) ctx.addIssue({ code: 'custom', path, message })
  })
const [rubricFields, guideFields] = [inWords(rubricSchema), inWords(guideSchema)]

type Props = { activityId: number; data: Page; refresh: () => Promise<Page | undefined> }

/** What was new has an id after saving. Without it, saving again would make it a second time. */
async function afterSaving({ refresh }: Props, form: { reset: (values: never) => void }, status: 'draft' | 'ready') {
  const now = await refresh()
  if (now) form.reset(valuesOf(now))
  toast(status === 'ready' ? 'Saved. Markers can use it now.' : 'Draft saved. Markers cannot use it yet.', 'success')
}

function Rubric(props: Props) {
  const form = useForm(rubricFields, trpc.assignments.saveRubric.mutationOptions(), {
    values: valuesOf(props.data),
    input: (values) => ({ activityId: props.activityId, ...values }),
    done: (_, { status }): Promise<void> => afterSaving(props, form, status),
  })
  return (
    <Form form={form}>
      <Editor form={form} {...props} asDraft={() => form.submit({ status: 'draft' })} />
    </Form>
  )
}

function Guide(props: Props) {
  const form = useForm(guideFields, trpc.assignments.saveGuide.mutationOptions(), {
    values: valuesOf(props.data),
    input: (values) => ({ activityId: props.activityId, ...values }),
    done: (_, { status }): Promise<void> => afterSaving(props, form, status),
  })
  return (
    <Form form={form}>
      <Editor form={form} {...props} asDraft={() => form.submit({ status: 'draft' })} />
    </Form>
  )
}

function Editor({ form, activityId, data: { method, maxPoints }, asDraft }: Omit<Props, 'refresh'> & { form: BoundForm; asDraft: () => void }) {
  const isRubric = method === 'rubric'
  const criteria = form.values.criteria as Criterion[]
  const comments = form.values.comments as string[]
  const setCriteria = (next: Criterion[]) => form.set('criteria', next)
  return (
    <>
      <Card className="space-y-6">
        <Input label="Name" maxLength={200} required {...form.field('name')} />
        <MarkdownField label="Description" rows={3} {...form.field('description')} />
      </Card>

      <section aria-labelledby="criteria" className="space-y-4">
        <h2 id="criteria" className="text-2xl/7 font-bold">
          Criteria
        </h2>
        <p className="text-muted">
          {isRubric ? 'The marker picks one level for each criterion.' : 'The marker gives each criterion a score.'} The sum is turned into a grade out of {maxPoints}.
        </p>
        <ErrorText>{form.errors.criteria}</ErrorText>
        {criteria.map((criterion, index) => (
          <CriterionCard
            key={index}
            form={form}
            isRubric={isRubric}
            index={index}
            isLast={index === criteria.length - 1}
            isFull={criteria.length >= 50}
            move={(by) => setCriteria(criteria.with(index, criteria[index + by] as Criterion).with(index + by, criterion))}
            copy={() => setCriteria(criteria.toSpliced(index + 1, 0, { ...criterion, id: null, levels: criterion.levels.map((level) => ({ ...level, id: null })) }))}
            remove={() => setCriteria(criteria.toSpliced(index, 1))}
          />
        ))}
        <Button icon="plus" disabled={criteria.length >= 50} onClick={() => setCriteria([...criteria, newCriterion(method)])}>
          Add criterion
        </Button>
      </section>

      <section aria-labelledby="saved-comments" className="space-y-3">
        <h2 id="saved-comments" className="text-2xl/7 font-bold">
          Frequently used comments
        </h2>
        <p className="text-muted">
          Markers can add these to a comment with one choice.
          {isRubric && ' For a rubric this also needs "Markers can write a comment for each criterion", under Options.'}
        </p>
        {comments.map((_, index) => (
          <div key={index} className="flex items-end gap-2">
            <Textarea className="min-w-0 flex-1" label={`Comment ${index + 1}`} rows={2} maxLength={2000} {...form.field(`comments.${index}`)} />
            <Button variant="ghost" icon="trash" aria-label={`Delete comment ${index + 1}`} onClick={() => form.set('comments', comments.toSpliced(index, 1))} />
          </div>
        ))}
        <Button icon="plus" disabled={comments.length >= 100} onClick={() => form.set('comments', [...comments, ''])}>
          Add comment
        </Button>
      </section>

      <Card className="space-y-4">
        <h2 className="text-2xl/7 font-bold">Options</h2>
        <Checkbox label={`Students can read the ${method} before they are graded`} {...form.field('options.preview')} />
        <Checkbox label="Students see the points" {...form.field('options.show_points')} />
        {isRubric && (
          <>
            <Checkbox label="Markers can write a comment for each criterion" {...form.field('options.comments')} />
            <Checkbox label="Students see those comments" {...form.field('options.show_comments')} />
            <Checkbox label="The lowest levels keep their points" description="Off: the lowest level everywhere gives a grade of 0." {...form.field('options.keep_minimum')} />
          </>
        )}
      </Card>

      <StickyFooter>
        <Submit>Save and make it ready</Submit>
        <Button onClick={asDraft}>Save as draft</Button>
        <Button to={`/activities/${activityId}`}>Cancel</Button>
      </StickyFooter>
    </>
  )
}

type CardProps = {
  form: BoundForm
  isRubric: boolean
  index: number
  isLast: boolean
  isFull: boolean
  move: (by: 1 | -1) => void
  copy: () => void
  remove: () => void
}

function CriterionCard({ form, isRubric, index, isLast, isFull, move, copy, remove }: CardProps) {
  const at = `criteria.${index}`
  const { levels } = (form.values.criteria as Criterion[])[index] as Criterion
  const setLevels = (next: Level[]) => form.set(`${at}.levels`, next)
  const name = `criterion ${index + 1}`
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <Input className="min-w-56 flex-1" label={`Criterion ${index + 1}`} maxLength={200} {...form.field(`${at}.title`)} />
        {!isRubric && <Input type="number" min={0.01} step={0.01} className="w-36" label="Maximum score" {...form.field(`${at}.max_points`)} />}
        <div className="flex">
          <Button variant="ghost" icon="arrow-up" disabled={index === 0} aria-label={`Move ${name} up`} onClick={() => move(-1)} />
          <Button variant="ghost" icon="arrow-down" disabled={isLast} aria-label={`Move ${name} down`} onClick={() => move(1)} />
          <Button variant="ghost" icon="document-duplicate" disabled={isFull} aria-label={`Copy ${name}`} onClick={copy} />
          <Button variant="ghost" icon="trash" aria-label={`Delete ${name}`} onClick={remove} />
        </div>
      </div>
      {isRubric ? (
        <>
          <ul className="flex flex-wrap gap-3">
            {levels.map((_, place) => (
              <li key={place} className="min-w-44 flex-1 space-y-2 rounded-md border border-line p-3">
                <Textarea label={`Level ${place + 1}`} rows={3} maxLength={2000} {...form.field(`${at}.levels.${place}.body`)} />
                <div className="flex items-end gap-2">
                  <Input type="number" min={0} step={0.01} className="min-w-0 flex-1" label="Points" {...form.field(`${at}.levels.${place}.points`)} />
                  <Button variant="ghost" icon="trash" aria-label={`Delete level ${place + 1} of ${name}`} onClick={() => setLevels(levels.toSpliced(place, 1))} />
                </div>
              </li>
            ))}
          </ul>
          <ErrorText>{form.errors[`${at}.levels`]}</ErrorText>
          <Button
            size="sm"
            icon="plus"
            disabled={levels.length >= 20}
            onClick={() => setLevels([...levels, { id: null, body: '', points: Math.max(-1, ...levels.map((level) => level.points ?? 0)) + 1 }])}
          >
            Add level
          </Button>
        </>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          <Textarea label="Description for students" rows={3} maxLength={5000} {...form.field(`${at}.student_text`)} />
          <Textarea label="Description for markers" rows={3} maxLength={5000} {...form.field(`${at}.marker_text`)} />
        </div>
      )}
    </Card>
  )
}
