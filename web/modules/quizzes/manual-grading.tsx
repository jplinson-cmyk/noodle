import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { count, type ManualChoice, type MarkInput, manualChoices, manualSizes, markProblem, points } from '../../../shared/quizzes.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { failure } from '../../app/failure.ts'
import { Button, EmptyState, Heading, Input, LinkButton, Load, Pagination, Select, Table, Textarea, toast, useList } from '../../ui/index.ts'
import { once } from '../questions/parts.tsx'
import { QuestionReview } from '../questions/question-review.tsx'
import { Ground, goTo } from './attempt-parts.tsx'
import { type Frame, ReportPage, sizes } from './report-parts.tsx'

type Place = { slot: number; which: ManualChoice }
type Page = { activityId: number; frame: Frame; group: number | null }

/** One question at a time, for everyone who answered it. */
export default function ManualGradingPage() {
  return <ReportPage report="/manual-grading">{(page) => <ManualGrading {...page} />}</ReportPage>
}

const top = 'manual-grading'

function ManualGrading(page: Page) {
  const [list, setList] = useList({ slot: 0, which: 'waiting', size: 20, page: 1 })
  const which = (list.which in manualChoices ? list.which : 'waiting') as ManualChoice
  const size = manualSizes.includes(list.size) ? list.size : 20
  const open = (place: Partial<Place & { size: number }>) => {
    setList(place)
    goTo(top)
  }
  return (
    <div id={top} tabIndex={-1} className="scroll-mt-20 outline-none">
      {list.slot === 0 ? (
        <Questions {...page} open={open} />
      ) : (
        <>
          <p className="mb-3">
            <LinkButton onClick={() => open({ slot: 0, which: 'waiting' })}>Back to the list of questions</LinkButton>
          </p>
          <OneQuestion
            // What was typed belongs to this list. Other pages of it keep it.
            key={`${list.slot} ${which} ${size} ${page.group}`}
            {...page}
            slot={list.slot}
            which={which}
            size={size}
            page={Math.max(1, list.page)}
            toPage={(page) => {
              setList({ page })
              goTo(top)
            }}
            open={open}
          />
        </>
      )}
    </div>
  )
}

function Questions({ activityId, group, open }: Page & { open: (place: Place) => void }) {
  const query = useQuery(trpc.quizzes.manual.queryOptions({ activityId, group }))
  const nothing = (
    <EmptyState icon="pencil-square" title="No questions need a person to mark them">
      Every question in this quiz marks itself.
    </EmptyState>
  )
  return (
    <Load query={query} empty={nothing}>
      {(questions) => (
        <>
          <Heading level={3} className="mb-3">
            Questions that need grading
          </Heading>
          <Table
            label="Questions that need grading"
            head={['Question', 'Question name', 'To grade', 'Graded by a person', 'Total'].map((label) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          >
            {questions.map(({ slot, number, name, waiting, marked, total }) => {
              const cell = (many: number, which: ManualChoice, words: string) => (
                <td className="sm:whitespace-nowrap">
                  {many}
                  {many > 0 && (
                    <LinkButton className="ms-2" onClick={() => open({ slot, which })}>
                      {words}
                      <span className="sr-only"> for question {number}</span>
                    </LinkButton>
                  )}
                </td>
              )
              return (
                <tr key={slot}>
                  <td>{number}</td>
                  <th scope="row">{name}</th>
                  {cell(waiting, 'waiting', `Grade ${count(waiting, 'attempt')}`)}
                  {cell(marked, 'marked', 'Change marks')}
                  {cell(total, 'all', 'Show all')}
                </tr>
              )
            })}
          </Table>
        </>
      )}
    </Load>
  )
}

type OneAnswer = Answer['quizzes']['manualQuestion']['answers'][number]
/** was: what stood there when somebody started to type. Null after they read that another person marked it too. */
type Typed = { answer: OneAnswer; mark: MarkInput; was: MarkInput | null; error?: string }

function OneQuestion({
  activityId,
  frame,
  group,
  slot,
  which,
  size,
  page,
  toPage,
  open,
}: Page & Place & { size: number; page: number; toPage: (page: number) => void; open: (place: Partial<Place & { size: number }>) => void }) {
  // Asked once, so that no answer moves away from under what somebody types.
  const query = useQuery(trpc.quizzes.manualQuestion.queryOptions({ activityId, group, slot, which, size, page }, once))
  const [typed, setTyped] = useState<Record<string, Typed>>({})
  const wrong = (errors: Record<string, string>, clash: boolean) => {
    setTyped((now) => Object.fromEntries(Object.entries(now).map(([id, one]) => [id, { ...one, error: errors[id], was: clash && errors[id] ? null : one.was }])))
    const first = Object.keys(errors)[0]
    // It can stand on another page of the list.
    if (first && !document.getElementById(`answer-${first}`)) toast(`${typed[first]?.answer.name}: ${errors[first]}`, 'danger')
    else if (first) goTo(`answer-${first}`)
  }
  const save = useMutation(
    trpc.quizzes.manualSave.mutationOptions({
      onSuccess: async (saved) => {
        toast(saved === 0 ? 'Nothing to save.' : `${count(saved, 'mark')} saved.`, 'success')
        setTyped({})
        // Marked answers leave the waiting list, so the next ones move up to this page.
        if (which !== 'waiting' && query.data && page * size < query.data.total) return toPage(page + 1)
        const { data } = await query.refetch()
        if (which === 'waiting' && data?.total === 0) open({ slot: 0 })
        else goTo(top)
      },
      onError: (error) => {
        const { fields, message } = failure(error)
        const errors = Object.fromEntries(Object.entries(fields).flatMap(([field, text]) => (/^marks\.\d+\.points$/.test(field) ? [[field.split('.')[1], text]] : [])))
        if (Object.keys(errors).length > 0) wrong(errors, true)
        else toast(message, 'danger')
      },
    }),
  )
  const send = () => {
    const errors = Object.fromEntries(
      Object.entries(typed).flatMap(([id, { answer, mark }]) => {
        const problem = markProblem(mark.points, answer.max_points, answer.marker !== null && answer.review.question.type === 'essay')
        return problem ? [[id, problem]] : []
      }),
    )
    if (Object.keys(errors).length > 0) return wrong(errors, false)
    save.mutate({ activityId, marks: Object.entries(typed).map(([id, { mark, was }]) => ({ id: Number(id), ...mark, was })) })
  }
  const set = (answer: OneAnswer, change: Partial<MarkInput>) =>
    setTyped((now) => {
      const { mark, was } = now[answer.id] ?? { mark: answer.mark, was: answer.mark }
      return { ...now, [answer.id]: { answer, mark: { ...mark, ...change }, was } }
    })

  return (
    <Load query={query}>
      {({ number, name, total, page, answers }) => (
        <>
          <Heading level={3} className="text-xl">
            Question {number}: {name}
          </Heading>
          <div className="my-4 grid gap-4 sm:grid-cols-2 lg:max-w-2xl">
            <Select label="Attempts to grade" options={manualChoices} value={which} onChange={(which: ManualChoice) => open({ which })} />
            <Select label="Questions on each page" options={sizes(manualSizes)} value={size} onChange={(size: number) => open({ size })} />
          </div>
          {answers.length === 0 ? (
            <EmptyState icon="check-circle" title="Nothing to grade here" />
          ) : (
            <>
              <p role="status" className="mb-3 text-muted">
                Showing {(page - 1) * size + 1} to {Math.min(page * size, total)} of {total}
              </p>
              <form
                noValidate
                className="space-y-6"
                onSubmit={(event) => {
                  event.preventDefault()
                  send()
                }}
              >
                {answers.map((answer) => {
                  const { mark, error } = typed[answer.id] ?? { mark: answer.mark }
                  return (
                    <section
                      key={answer.id}
                      id={`answer-${answer.id}`}
                      tabIndex={-1}
                      aria-labelledby={`who-${answer.id}`}
                      className="scroll-mt-20 rounded-md border border-line bg-surface p-4 outline-none"
                    >
                      <h4 id={`who-${answer.id}`} className="mb-3 font-bold">
                        Attempt {answer.attempt} by {answer.name}
                      </h4>
                      <Ground>
                        <QuestionReview review={answer.review} mine={false} />
                      </Ground>
                      <div className="mt-4 space-y-4">
                        <Textarea label="Comment" value={mark.comment} maxLength={10_000} onChange={(comment: string) => set(answer, { comment })} />
                        <Input
                          label={`Mark out of ${points(answer.max_points, frame.decimals.marks)}`}
                          inputMode="decimal"
                          inputClass="max-w-40"
                          maxLength={20}
                          value={mark.points}
                          error={error}
                          onChange={(points: string) => set(answer, { points })}
                        />
                        {answer.marker && <p className="text-sm text-muted">Marked by {answer.marker}</p>}
                      </div>
                    </section>
                  )
                })}
                <Button type="submit" variant="primary" busy={save.isPending}>
                  Save and go to next page
                </Button>
              </form>
              <Pagination page={page} perPage={size} total={total} />
            </>
          )}
        </>
      )}
    </Load>
  )
}
