import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { z } from 'zod'
import { bodyText, timeRemaining } from '../../../shared/assignments.ts'
import { uploads } from '../../../shared/files.ts'
import { trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import {
  Alert,
  type BoundForm,
  Button,
  Card,
  Checkbox,
  CheckboxGroup,
  FileField,
  FileList,
  Form,
  Markdown,
  MarkdownField,
  Modal,
  ModalButtons,
  ModalClose,
  Submit,
  Time,
  toast,
  useForm,
} from '../../ui/index.ts'
import { Comments, Criteria, count, Fact, Facts, LateBadge, SavedFiles, type Student, Version } from './parts.tsx'

/** The student's own work: buttons, the form, the status, feedback and earlier attempts. */
export function StudentWork({ activityId, student }: { activityId: number; student: Student }) {
  const [editing, setEditing] = useState(false)
  const { teamProblem, waitingFor, returnNote, preview, earlier, canWrite, canSendAgain } = student
  const mayEdit = (canWrite || canSendAgain) && (student.takesText || student.takesFiles)
  return (
    <>
      {teamProblem && <Alert tone="warning">{teamProblem}</Alert>}
      {student.isLocked ? (
        <Alert tone="warning">Your teacher has locked your work, so you cannot change it.</Alert>
      ) : (
        student.opensAt && (
          <Alert>
            You can hand in work from <Time value={student.opensAt} />.
          </Alert>
        )
      )}
      {waitingFor && waitingFor.length > 0 && <Alert>These members of your group still have to submit: {waitingFor.join(', ')}</Alert>}
      {returnNote && (
        <section aria-labelledby="return-note" className="rounded-md border border-warning-line bg-warning-soft p-4">
          <h2 id="return-note" className="mb-2 font-bold">
            What to change
          </h2>
          <Markdown text={returnNote} />
        </section>
      )}

      {mayEdit &&
        (editing ? (
          <WorkForm activityId={activityId} student={student} close={() => setEditing(false)} />
        ) : (
          <Actions activityId={activityId} student={student} edit={() => setEditing(true)} />
        ))}

      <WorkStatus student={student} />
      {student.feedback && (
        <section aria-labelledby="feedback" className="space-y-3">
          <h2 id="feedback" className="text-2xl/7 font-bold">
            Feedback
          </h2>
          <Feedback feedback={student.feedback} />
        </section>
      )}
      {preview && (
        <details className="rounded-md border border-line bg-surface p-4">
          <summary className="cursor-pointer font-bold">How your work will be graded</summary>
          <div className="mt-4">
            <Criteria form={preview} />
          </div>
        </details>
      )}
      {earlier.length > 0 && <h2 className="text-2xl/7 font-bold">Previous attempts</h2>}
      {earlier.map((version) => (
        <details key={version.id} className="rounded-md border border-line bg-surface p-4">
          <summary className="cursor-pointer font-bold">Attempt {version.number}</summary>
          <div className="mt-4 space-y-4">
            <Version version={version} />
            {version.feedback && (
              <>
                <h3 className="font-bold">Feedback</h3>
                <Feedback feedback={version.feedback} />
              </>
            )}
          </div>
        </details>
      ))}
    </>
  )
}

const hasContent = (work: Student['draft']) => work !== null && (Boolean(work.body) || work.files.length > 0)

/** After something was sent. In a group it can still wait for the others. */
const sayWhere = ({ isSent }: { isSent: boolean }) =>
  isSent ? toast('Your work was submitted.', 'success') : toast('Saved. The work goes in when every member of your group has submitted.', 'success')

function Actions({ activityId, student, edit }: { activityId: number; student: Student; edit: () => void }) {
  const { canWrite, canSendAgain, hasSubmitStep, hasAgreed } = student
  if (!canWrite) return canSendAgain && <Buttons>{<Button onClick={edit}>Send a newer version</Button>}</Buttons>
  if (!hasContent(student.draft ?? student.sent)) {
    return (
      <Buttons>
        <Button variant="primary" onClick={edit}>
          Add submission
        </Button>
      </Buttons>
    )
  }
  return (
    <Buttons>
      {hasSubmitStep && hasContent(student.draft) && !hasAgreed && <SubmitWork activityId={activityId} needsStatement={student.needsStatement} />}
      <Button onClick={edit}>Edit submission</Button>
      <RemoveWork activityId={activityId} />
    </Buttons>
  )
}
const Buttons = ({ children }: { children: React.ReactNode }) => <div className="flex flex-wrap gap-2">{children}</div>

const agreement = z.object({ statement: z.boolean() })
const Statement = ({ form }: { form: BoundForm }) => (
  <Checkbox label="This is my own work. Where I used the words or ideas of other people, I say so." {...form.field('statement')} />
)

function SubmitWork({ activityId, needsStatement }: { activityId: number; needsStatement: boolean }) {
  return (
    <Modal title="Submit assignment" size="md" trigger={<Button variant="primary">Submit assignment</Button>}>
      {(close) => <SubmitForm activityId={activityId} needsStatement={needsStatement} close={close} />}
    </Modal>
  )
}

function SubmitForm({ activityId, needsStatement, close }: { activityId: number; needsStatement: boolean; close: () => void }) {
  const form = useForm(agreement, trpc.assignments.submit.mutationOptions(), {
    values: { statement: false },
    input: ({ statement }) => ({ activityId, statement }),
    done: (result) => {
      sayWhere(result)
      close()
    },
  })
  return (
    <Form form={form}>
      <p>After this you cannot edit this version. Do you want to hand in your work for grading?</p>
      {needsStatement && <Statement form={form} />}
      <ModalButtons>
        <ModalClose>
          <Button>Cancel</Button>
        </ModalClose>
        <Submit>Submit assignment</Submit>
      </ModalButtons>
    </Form>
  )
}

function RemoveWork({ activityId }: { activityId: number }) {
  const remove = useMutation(trpc.assignments.removeWork.mutationOptions({ ...told, onSuccess: () => toast('Your work was removed.', 'success') }))
  return (
    <Button busy={remove.isPending} confirm="Remove your submission? Your text and files are deleted. This cannot be undone." onClick={() => remove.mutate({ activityId })}>
      Remove submission
    </Button>
  )
}

const work = z.object({ body: bodyText, uploads: uploads(20), statement: z.boolean(), keep: z.array(z.number()) })

/** A draft, the sent work itself where nothing has to be submitted by hand, or a newer version of what was sent. */
function WorkForm({ activityId, student, close }: { activityId: number; student: Student; close: () => void }) {
  const { canWrite, hasSubmitStep, needsStatement, maxFiles, maxMb, fileTypes, wordLimit, team } = student
  const again = !canWrite
  const saved = student.draft ?? student.sent
  const files = saved?.files ?? []
  const values = { body: saved?.body ?? '', uploads: [], statement: false, keep: files.map((file) => file.id) }

  const done = (result: { isSent: boolean }) => {
    if (hasSubmitStep && !again) toast('Draft saved. It has not been submitted yet.', 'success')
    else sayWhere(result)
    close()
  }
  const draft = useForm(work, trpc.assignments.save.mutationOptions(), { values, input: ({ keep: _, ...typed }) => ({ activityId, ...typed }), done })
  const newer = useForm(work, trpc.assignments.sendNewer.mutationOptions(), { values, input: (typed) => ({ activityId, ...typed }), done })
  const form = again ? newer : draft
  const remove = useMutation(trpc.assignments.removeFile.mutationOptions(told))

  const most = maxFiles === 1 ? `1 file, up to ${maxMb} MB.` : `Up to ${maxFiles} files of ${maxMb} MB each.`
  return (
    <Card>
      <Form form={form}>
        <h2 className="text-2xl/7 font-bold">{again ? 'Newer version' : 'Your submission'}</h2>
        {again && <p>This replaces what you sent before.</p>}
        {student.takesText && (
          <MarkdownField label="Online text" rows={12} description={wordLimit === null ? undefined : `Up to ${count(wordLimit, 'word')}.`} {...form.field('body')} />
        )}
        {student.takesFiles && (
          <>
            {!again && <SavedFiles label="Saved files" files={files} busy={remove.isPending} onRemove={(fileId) => remove.mutate({ activityId, fileId })} />}
            {again && files.length > 0 && (
              <CheckboxGroup
                label="Files you sent before"
                description="Untick a file to leave it out of the newer version."
                options={files.map(({ id, name }) => ({ value: id, label: name }))}
                {...form.field('keep')}
              />
            )}
            <FileField
              multiple
              label="File submissions"
              max={maxFiles}
              maxMb={maxMb}
              accept={fileTypes.map((type) => `.${type}`).join(',') || undefined}
              description={fileTypes.length > 0 ? `${most} Types: ${fileTypes.join(', ')}.` : most}
              {...form.field('uploads')}
            />
          </>
        )}
        {needsStatement && (again || !hasSubmitStep) && <Statement form={form} />}
        <div className="flex flex-wrap gap-2">
          <Submit>{again ? 'Submit assignment' : 'Save changes'}</Submit>
          <Button onClick={close}>Cancel</Button>
        </div>
        {hasSubmitStep && !again && (
          <p className="text-sm text-muted">
            {team
              ? 'Your group can see and change a draft. Staff see only that there is one until it is submitted.'
              : 'Only you can open a draft. Staff see only that there is one until you submit it.'}
          </p>
        )}
      </Form>
    </Card>
  )
}

function WorkStatus({ student }: { student: Student }) {
  const { sent, draft, isReturned, isMarked, maxAttempts, number, deadline, extendedUntil, team } = student
  const takesWork = student.takesText || student.takesFiles
  const remaining = timeRemaining(deadline, isReturned ? null : (sent?.submittedAt ?? null))
  const shown = draft ?? sent
  return (
    <section aria-labelledby="submission-status" className="space-y-3">
      <h2 id="submission-status" className="text-2xl/7 font-bold">
        Submission status
      </h2>
      <Facts>
        {team && <Fact name="Group">{team}</Fact>}
        {(number > 1 || maxAttempts !== null) && <Fact name="Attempt number">{maxAttempts === null ? number : `${number} of ${maxAttempts}`}</Fact>}
        <Fact name="Submission status" tone={sent && !isReturned ? 'success' : 'neutral'}>
          <span className="flex flex-wrap items-center gap-2">
            {isReturned ? (
              'Returned for another try'
            ) : sent ? (
              <>
                Submitted for grading
                {sent.isLate && <LateBadge />}
              </>
            ) : hasContent(draft) ? (
              'Draft (not submitted)'
            ) : takesWork ? (
              'Not submitted'
            ) : (
              'Nothing to hand in here'
            )}
          </span>
        </Fact>
        <Fact name="Grading status" tone={isMarked ? 'success' : 'neutral'}>
          {isMarked || (student.feedback && !sent) ? 'Graded' : 'Not graded'}
        </Fact>
        {remaining && (
          <Fact name="Time remaining" tone={remaining.tone}>
            {remaining.text}
          </Fact>
        )}
        {extendedUntil && (
          <Fact name="Extension due date">
            <Time value={extendedUntil} />
          </Fact>
        )}
        {sent && !isReturned && (
          <Fact name="Received">
            <Time value={sent.submittedAt} />
          </Fact>
        )}
        {shown?.modifiedAt && hasContent(shown) && (
          <Fact name="Last modified">
            <Time value={shown.modifiedAt} />
          </Fact>
        )}
        {shown?.body && (
          <Fact name="Online text">
            <Markdown text={shown.body} />
          </Fact>
        )}
        {shown && shown.files.length > 0 && (
          <Fact name="File submissions">
            <FileList files={shown.files} />
          </Fact>
        )}
        {shown && (
          <Fact name="Submission comments">
            <Comments submissionId={shown.id} />
          </Fact>
        )}
      </Facts>
    </section>
  )
}

/** What one version was given. */
const Feedback = ({ feedback: { grade, gradedAt, gradedBy, comments, files, criteria } }: { feedback: NonNullable<Student['feedback']> }) => (
  <Facts>
    {grade !== null && <Fact name="Grade">{grade}</Fact>}
    <Fact name="Graded on">
      <Time value={gradedAt} />
    </Fact>
    {gradedBy && <Fact name="Graded by">{gradedBy}</Fact>}
    {criteria && (
      <Fact name={criteria.name}>
        <Criteria form={criteria} />
      </Fact>
    )}
    {comments && (
      <Fact name="Feedback comments">
        <Markdown text={comments} />
      </Fact>
    )}
    {files.length > 0 && (
      <Fact name="Feedback files">
        <FileList files={files} />
      </Fact>
    )}
  </Facts>
)
