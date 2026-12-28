import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { FORM_OPTIONS, type Picks, workOut } from '../../../shared/advanced-grading.ts'
import { markFields, returnFields, WORKFLOW } from '../../../shared/assignments.ts'
import { trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { useUnsaved } from '../../app/unsaved.ts'
import {
  Alert,
  Badge,
  type BoundForm,
  Button,
  Checkbox,
  DateTimeField,
  ErrorText,
  FileField,
  Form,
  Input,
  Markdown,
  MarkdownField,
  Modal,
  Select,
  Submit,
  Textarea,
  toast,
  useForm,
} from '../../ui/index.ts'
import { type Marking, type Target, withShow } from './grader.tsx'
import { pointsText, SavedFiles } from './parts.tsx'

const seenTexts = {
  held: 'Saved. The student sees nothing until it is released.',
  shown: 'Mark saved and shown to the student.',
  hidden: 'Mark saved. The student sees it after release.',
}

/** The mark of the newest version, or of a student who sent nothing. */
export function MarkPanel({ data, show }: { data: Marking; show: string }) {
  const navigate = useNavigate()
  const { frozen, item, form: criteria, work, activity, student } = data
  // What the marker had before them when they began. When work comes in meanwhile, the server says so.
  const [target] = useState<Target>(work ? { submissionId: work.id } : { activityId: activity.id, key: student.key })
  // Giving one member another mark is a choice of the marker, so it stays after saving.
  const [wholeGroup, setWholeGroup] = useState(true)
  const values = {
    points: data.points,
    feedback: data.feedback,
    uploads: [] as string[],
    picks: data.picks,
    state: data.states.length > 0 ? data.state : null,
    markerId: data.mayAllocate ? data.markerId : undefined,
    wholeGroup,
  }
  const form = useForm(markFields, trpc.assignments.mark.mutationOptions(), {
    values,
    input: (given) => ({ target, ...given }),
    done: ({ seen }, given) => {
      setWholeGroup(given.wholeGroup)
      // The added files are among the saved ones now.
      form.reset({ ...given, uploads: [] })
      toast(seenTexts[seen], 'success')
    },
  })
  useUnsaved(JSON.stringify(form.values) !== JSON.stringify(values))
  const remove = useMutation(trpc.assignments.removeFeedbackFile.mutationOptions(told))

  const saveAndNext = async () => {
    const sent = await form.submit()
    if (sent && sent.result.next !== null) navigate(withShow(`/submissions/${sent.result.next}`, show))
  }

  return (
    <Form form={form} className="flex min-h-0 flex-1 flex-col">
      <div className="relative flex-1 space-y-6 p-4 lg:overflow-y-auto">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-xl/6 font-bold">Grade</h2>
          <Badge tone={data.isReleased ? 'success' : 'neutral'}>{data.isReleased ? 'Released' : 'Hidden from the student'}</Badge>
        </div>

        {frozen ? (
          <Alert tone="warning">
            {frozen === 'review'
              ? 'This mark is already being reviewed or released. Only a teacher can change it.'
              : 'This grade was locked or changed in the gradebook. Clear that there to change it here.'}
            {data.grade !== null && <strong className="block">Grade: {data.grade}</strong>}
          </Alert>
        ) : (
          <>
            {criteria ? (
              <PickCriteria form={form} criteria={criteria} max={item.maxPoints} />
            ) : item.type === 'scale' ? (
              <Select label="Grade" empty="No grade" options={(item.words ?? []).map((word, index) => ({ value: index + 1, label: word }))} {...form.field('points')} />
            ) : (
              item.type === 'value' && (
                <Input
                  type="number"
                  min={0}
                  max={item.maxPoints}
                  step={0.01}
                  label={`Grade out of ${item.maxPoints}`}
                  description={data.formIsMissing ? 'The rubric or marking guide is not ready yet, so you give a plain grade.' : undefined}
                  {...form.field('points')}
                />
              )
            )}
            {data.givesComments && <MarkdownField label="Feedback comments" rows={6} {...form.field('feedback')} />}
            {data.givesFiles && (
              <>
                <SavedFiles label="Feedback files" files={data.feedbackFiles} busy={remove.isPending} onRemove={(fileId) => remove.mutate({ target, fileId })} />
                <FileField multiple max={5} label="Add feedback files" {...form.field('uploads')} />
              </>
            )}
            {data.canSplit && <Checkbox label="Give this grade and feedback to the whole group" {...form.field('wholeGroup')} />}
            {data.states.length > 0 && (
              <Select
                label="Marking state"
                description="The student sees the grade once the state is Released."
                options={data.states.map((state) => ({ value: state, label: WORKFLOW[state] }))}
                {...form.field('state')}
              />
            )}
          </>
        )}
        {data.mayAllocate && <Select label="Marker" empty="Nobody chosen" options={data.markers.map(({ id, name }) => ({ value: id, label: name }))} {...form.field('markerId')} />}
        {work && <Again data={data} submissionId={work.id} />}
      </div>
      <div className="sticky bottom-0 z-10 flex flex-wrap gap-2 border-t border-line bg-surface p-4">
        <Submit>Save changes</Submit>
        {data.next !== null && (
          <Button disabled={form.busy} onClick={saveAndNext}>
            Save and show next
          </Button>
        )}
      </div>
    </Form>
  )
}

/** A level or a score for each criterion, and what that makes. */
function PickCriteria({ form, criteria: given, max }: { form: BoundForm; criteria: NonNullable<Marking['form']>; max: number }) {
  const { points } = workOut(
    {
      method: given.method,
      options: { ...FORM_OPTIONS, keep_minimum: given.keepsMinimum },
      criteria: given.criteria.map(({ id, title, maxPoints, levels }) => ({
        id,
        title,
        student_text: null,
        marker_text: null,
        max_points: maxPoints,
        levels: levels.map((level) => ({ id: level.id, body: level.body, points: level.points ?? 0 })),
      })),
    },
    form.values.picks as Picks,
    max,
  )
  return (
    <div className="space-y-6">
      {given.description && <Markdown text={given.description} />}
      {given.criteria.map((criterion) => {
        const at = `picks.${criterion.id}`
        const level = form.field(`${at}.level`)
        const comment = form.field(`${at}.comment`)
        return (
          <fieldset key={criterion.id} data-invalid={form.errors[at] ? '' : undefined} className="space-y-3 border-t border-line pt-4">
            <legend className="sr-only">{criterion.title}</legend>
            <p className="font-bold wrap-anywhere" aria-hidden="true">
              {criterion.title}
            </p>
            {given.method === 'rubric' ? (
              <div className="space-y-2">
                {criterion.levels.map(({ id, body, points }) => (
                  <label
                    key={id}
                    className="flex cursor-pointer items-start gap-3 rounded-md border border-line p-3 text-sm has-checked:border-accent has-checked:bg-accent-soft has-checked:text-accent-content"
                  >
                    <input type="radio" name={at} checked={level.value === id} onChange={() => level.onChange?.(id)} className="choice mt-0.5 shrink-0" />
                    <span className="min-w-0 flex-1 wrap-anywhere">{body}</span>
                    <span className="shrink-0 font-bold">{pointsText(points ?? 0)}</span>
                  </label>
                ))}
              </div>
            ) : (
              <>
                {criterion.markerText && <Markdown text={criterion.markerText} className="text-sm text-muted" />}
                <Input type="number" min={0} step={0.01} max={criterion.maxPoints ?? 0} label={`Score out of ${criterion.maxPoints}`} {...form.field(`${at}.points`)} />
              </>
            )}
            <ErrorText>{form.errors[at]}</ErrorText>
            {given.takesComments && (
              <>
                <Textarea label="Comment" rows={2} maxLength={5000} {...comment} />
                {given.saved.length > 0 && (
                  <Select
                    hideLabel
                    size="sm"
                    label={`Add a saved comment to ${criterion.title}`}
                    empty="Add a saved comment"
                    // The place in the list, because two comments can begin with the same words.
                    options={given.saved.map((text, index) => ({ value: index, label: text.length > 80 ? `${text.slice(0, 80)}...` : text }))}
                    value={null}
                    onChange={(index: number | null) => index !== null && comment.onChange?.(`${comment.value ?? ''} ${given.saved[index]}`.trim())}
                  />
                )}
              </>
            )}
          </fieldset>
        )
      })}
      <p role="status" className="border-t border-line pt-4 font-bold">
        {points === null ? 'Grade: not complete yet' : `Grade: ${points} out of ${max}`}
      </p>
    </div>
  )
}

/** Another attempt for this student. */
function Again({ data, submissionId }: { data: Marking; submissionId: number }) {
  return (
    <div className="space-y-3 border-t border-line pt-4">
      <h2 className="font-bold">Another attempt</h2>
      {data.isReturned ? (
        <>
          <p>Returned. Waiting for the student to send it again.</p>
          <Markdown text={data.returnNote} />
        </>
      ) : !data.hasAttemptsLeft ? (
        <p className="text-muted">No attempts are left for this student.</p>
      ) : (
        data.canReturn && (
          <Modal title="Return for another try" trigger={<Button>Return for another try</Button>}>
            {(close) => <ReturnForm submissionId={submissionId} isClosed={data.isClosed} close={close} />}
          </Modal>
        )
      )}
    </div>
  )
}

function ReturnForm({ submissionId, isClosed, close }: { submissionId: number; isClosed: boolean; close: () => void }) {
  const form = useForm(returnFields, trpc.assignments.returnWork.mutationOptions(), {
    values: { note: '', until: null },
    input: (given) => ({ submissionId, ...given }),
    saved: 'Returned to the student for another try.',
    done: close,
  })
  return (
    <Form form={form}>
      <MarkdownField
        label="What should the student change?"
        description="The student sees this at once. A grade already saved stays until you replace it."
        rows={6}
        {...form.field('note')}
      />
      <DateTimeField label="New deadline for this student" description={isClosed ? 'Needed, because the assignment is closed.' : 'Optional.'} {...form.field('until')} />
      <div>
        <Submit>Return work</Submit>
      </div>
    </Form>
  )
}
