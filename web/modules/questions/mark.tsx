import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { z } from 'zod'
import { type MarkInput, markInput } from '../../../shared/quizzes.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { useCourse } from '../../app/course.tsx'
import { useFrame } from '../../app/frame.tsx'
import { Badge, Button, Card, Form, Input, Load, Markdown, PageHeader, Submit, Textarea, Time, toast, useForm } from '../../ui/index.ts'
import { once } from './parts.tsx'
import { QuestionReview } from './question-review.tsx'

type Attempt = Answer['questions']['marking']['attempt']
type Marks = Record<string, MarkInput>

/** All answers of one attempt, with a mark and feedback for each. */
export default function MarkAttempt() {
  const attemptId = useNumber('attempt')
  const attempt = useQuery(trpc.questions.marking.attempt.queryOptions({ attemptId }, once))
  const quiz = attempt.data?.quiz
  const course = useCourse(quiz?.courseId)
  useFrame({ courseId: quiz?.courseId, activityId: quiz?.id })
  return (
    <Load query={attempt} whole>
      {(data) => {
        const { quiz, student, number, submitted_at, finished } = data
        return (
          <div className="space-y-6">
            <PageHeader
              title={student}
              tabTitle={`Attempt ${number} by ${student}`}
              breadcrumbs={[
                { label: course.data?.code ?? '', to: `/courses/${quiz.courseId}` },
                { label: quiz.title, to: `/activities/${quiz.id}` },
                { label: 'Attempts', to: `/activities/${quiz.id}/attempts` },
                { label: `Attempt ${number}` },
              ]}
            >
              Attempt {number}
              {submitted_at && (
                <>
                  , finished <Time value={submitted_at} />
                </>
              )}
            </PageHeader>
            {!finished && <p className="text-sm text-muted">The student is still working on this attempt. You can mark it once it is finished.</p>}
            <MarkForm key={attemptId} attemptId={attemptId} attempt={data} refresh={async () => (await attempt.refetch()).data?.marks} />
          </div>
        )
      }}
    </Load>
  )
}

const marksInput = z.object({ marks: z.record(z.string(), markInput) })

function MarkForm({ attemptId, attempt, refresh }: { attemptId: number; attempt: Attempt; refresh: () => Promise<Marks | undefined> }) {
  const navigate = useNavigate()
  // What the typed marks started from. When somebody else marked meanwhile, the server sees that and asks once more.
  const [before, setBefore] = useState<Marks>(attempt.marks)
  const form = useForm(marksInput, trpc.questions.marking.save.mutationOptions(), {
    values: { marks: attempt.marks },
    input: ({ marks }) => ({ attemptId, marks: Object.entries(marks).map(([id, mark]) => ({ id: Number(id), ...mark, before: before[id] ?? mark })) }),
  })

  const save = async (goOn: boolean) => {
    const typed = form.values.marks as Marks
    const saved = await form.submit()
    if (!saved) {
      const now = await refresh()
      if (!now) return false
      // A field that was left alone takes the newer value, and the next save replaces what the other did.
      for (const [id, mark] of Object.entries(now)) {
        for (const field of ['points', 'comment'] as const)
          if (typed[id]?.[field] === before[id]?.[field] && mark[field] !== typed[id]?.[field]) form.set(`marks.${id}.${field}`, mark[field])
      }
      setBefore(now)
      return false
    }
    const { message, next, marks } = saved.result
    toast(message, 'success')
    if (goOn && next !== null) navigate(`/attempts/${next}/mark`)
    else {
      setBefore(marks)
      form.reset({ marks })
      await refresh()
    }
    return saved
  }

  return (
    <Form form={{ ...form, submit: () => save(false) }} className="space-y-4">
      <ol className="space-y-4">
        {attempt.answers.map(({ id, review, needsMark, marker, information, max_points }, index) => {
          const marked = attempt.finished && review.question.type !== 'description'
          return (
            <li key={id}>
              <Card className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-semibold">Question {index + 1}</h2>
                  {marked && (needsMark ? <Badge tone="warning">Needs a mark</Badge> : <Badge>{marker ? `Marked by ${marker}` : 'Marked automatically'}</Badge>)}
                </div>
                <QuestionReview review={review} mine={false} />
                {information && (
                  <div className="rounded-md border border-info-line bg-info-soft px-4 py-3">
                    <h3 className="font-semibold">Information for markers</h3>
                    <Markdown text={information} />
                  </div>
                )}
                {marked && (
                  <div data-stacked className="grid items-start gap-4 border-t border-line pt-4 sm:grid-cols-[10rem_1fr]">
                    <Input
                      label={`Points out of ${max_points}`}
                      inputMode="decimal"
                      autoComplete="off"
                      description={review.question.type === 'essay' ? undefined : 'Clear it to go back to the automatic mark.'}
                      {...form.field(`marks.${id}.points`)}
                    />
                    <Textarea label="Feedback" rows={2} {...form.field(`marks.${id}.comment`)} />
                  </div>
                )}
              </Card>
            </li>
          )
        })}
      </ol>
      {attempt.finished && (
        <div className="flex flex-wrap gap-2">
          <Submit>Save marks</Submit>
          {attempt.hasNext && (
            <Button busy={form.busy} onClick={() => save(true)}>
              Save and mark the next one
            </Button>
          )}
        </div>
      )}
    </Form>
  )
}
