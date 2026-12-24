import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { count, points, stateLabel } from '../../../shared/quizzes.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told as failed } from '../../app/failure.ts'
import { Button, Checkbox, Icon, Load, Modal, ModalButtons, ModalClose, Pagination, StickyFooter, Table, TextLink } from '../../ui/index.ts'
import { told } from '../questions/parts.tsx'
import { goTo, idOf, stateIcon } from './attempt-parts.tsx'
import { Bars, columns, downloadOf, Filters, type Frame, NoAttempts, PersonCells, PersonHead, ReportPage, useAttempts } from './report-parts.tsx'

export default function GradesPage() {
  return <ReportPage report="">{(page) => <Grades {...page} />}</ReportPage>
}

const extra = { questions: 'Marks for each question' }

function Grades({ activityId, frame, group }: { activityId: number; frame: Frame; group: number | null }) {
  const { list, change, filter, size, page } = useAttempts(group)
  const [shown, setShown] = useState([...Object.keys(columns), ...Object.keys(extra)])
  const query = useQuery(trpc.quizzes.grades.queryOptions({ activityId, ...filter, size, page }, { placeholderData: keepPreviousData }))

  // What is ticked belongs to one list. With another filter nobody would see what they are about to delete.
  const about = JSON.stringify(filter)
  const [ticked, setTicked] = useState<{ about: string; ids: number[] }>({ about, ids: [] })
  const selected = ticked.about === about ? ticked.ids : []
  const select = (ids: number[]) => setTicked({ about, ids })

  const regrade = useMutation(trpc.quizzes.regrade.mutationOptions({ ...failed, onSuccess: () => goTo('regraded') }))
  const work = (attempts: number[] | null, save: boolean) => regrade.mutate({ activityId, attempts, group, save })
  const { canChange, decimals, questions, maximum } = frame
  const withQuestions = shown.includes('questions')

  return (
    <>
      <Filters {...{ list, change, filter, frame, extra, shown }} onShown={setShown} total={query.data?.total} download={downloadOf(activityId, 'grades', filter)} />
      {regrade.data && <Regraded saved={regrade.variables.save} result={regrade.data} decimals={decimals.marks} />}
      <Load query={query}>
        {({ rows, total, page, average }) => {
          const here = rows.flatMap(({ attempt }) => (attempt ? [attempt.id] : []))
          if (rows.length === 0) return <NoAttempts filter={filter} />
          return (
            <>
              {canChange && (
                <div className="mb-4 flex flex-wrap gap-2">
                  <Button
                    busy={regrade.isPending}
                    confirm="Regrade every finished attempt with the questions as they are now? Marks given by a person stay."
                    onClick={() => work(null, true)}
                  >
                    Regrade all
                  </Button>
                  <Button busy={regrade.isPending} onClick={() => work(null, false)}>
                    Dry run of a full regrade
                  </Button>
                </div>
              )}
              <Table
                label="Grades"
                head={
                  <>
                    {canChange && (
                      <th scope="col" className="w-10">
                        <Checkbox
                          hideLabel
                          label="Select every attempt on this page"
                          value={here.length > 0 && here.every((id) => selected.includes(id))}
                          partly={here.some((id) => selected.includes(id)) && !here.every((id) => selected.includes(id))}
                          onChange={(on: boolean) => select([...selected.filter((id) => !here.includes(id)), ...(on ? here : [])])}
                        />
                      </th>
                    )}
                    <PersonHead {...{ list, change, shown, frame }} />
                    {withQuestions &&
                      questions.map(({ slot, number, name, max }) => (
                        <th key={slot} scope="col" className="whitespace-nowrap" title={name}>
                          Q. {number}
                          <span className="block text-sm font-normal">/{points(max, decimals.marks)}</span>
                        </th>
                      ))}
                  </>
                }
              >
                {rows.map((row) => (
                  <tr key={`${row.person.id} ${row.attempt?.id}`}>
                    {canChange && (
                      <td>
                        {row.attempt && (
                          <Checkbox
                            hideLabel
                            label={`Select attempt ${row.attempt.number} of ${row.person.name}`}
                            value={selected.includes(row.attempt.id)}
                            onChange={(on: boolean) => select(on ? [...selected, row.attempt?.id as number] : selected.filter((id) => id !== row.attempt?.id))}
                          />
                        )}
                      </td>
                    )}
                    <PersonCells row={row} shown={shown} decimals={decimals.grade} />
                    {withQuestions &&
                      questions.map(({ slot }, index) => (
                        <td key={slot} className="whitespace-nowrap">
                          <Mark attempt={row.attempt} mark={row.marks[index] ?? null} decimals={decimals.marks} />
                        </td>
                      ))}
                  </tr>
                ))}
                {average && (
                  <tr className="font-bold">
                    {canChange && <td />}
                    <th scope="row" colSpan={1 + shown.filter((column) => column in columns && column !== 'grade').length}>
                      Overall average <span className="font-normal">({count(average.count, 'marked attempt')})</span>
                    </th>
                    {shown.includes('grade') && <td>{points(average.grade, decimals.grade)}</td>}
                    {withQuestions &&
                      questions.map(({ slot }, index) => <td key={slot}>{average.questions[index] == null ? '\u2013' : points(average.questions[index], decimals.marks)}</td>)}
                  </tr>
                )}
              </Table>
              <Pagination page={page} perPage={size} total={total} />
              {average && (
                <Bars
                  heading="Marked attempts by grade"
                  rows={average.ranges.map((many, range) => ({
                    label: `${points((range * maximum) / 10, decimals.grade)} to ${points(((range + 1) * maximum) / 10, decimals.grade)}`,
                    value: String(many),
                    length: (100 * many) / Math.max(...average.ranges),
                  }))}
                />
              )}
              {canChange && (
                <StickyFooter>
                  <p role="status" className="me-2">
                    {selected.length === 0 ? 'No attempt selected' : `${count(selected.length, 'attempt')} selected`}
                  </p>
                  <Button disabled={selected.length === 0} busy={regrade.isPending} onClick={() => work(selected, true)}>
                    Regrade selected attempts
                  </Button>
                  <Button disabled={selected.length === 0} busy={regrade.isPending} onClick={() => work(selected, false)}>
                    Dry run
                  </Button>
                  <Modal
                    title={`Delete ${count(selected.length, 'attempt')}?`}
                    size="sm"
                    trigger={
                      <Button variant="danger" disabled={selected.length === 0}>
                        Delete selected attempts
                      </Button>
                    }
                  >
                    {(close) => (
                      <Delete
                        activityId={activityId}
                        attempts={selected}
                        done={() => {
                          select([])
                          regrade.reset()
                          close()
                        }}
                      />
                    )}
                  </Modal>
                </StickyFooter>
              )}
            </>
          )
        }}
      </Load>
    </>
  )
}

type Row = Answer['quizzes']['grades']['rows'][number]

function Mark({ attempt, mark, decimals }: { attempt: Row['attempt']; mark: Row['marks'][number]; decimals: number }) {
  if (!attempt || !mark) return '\u2013'
  const words = stateLabel(mark.state, attempt.state === 'in_progress' || attempt.state === 'overdue')
  const icon = stateIcon(mark.state)
  return (
    <TextLink to={`/attempts/${attempt.id}/review#${idOf(mark)}`} className="inline-flex items-center gap-1" title={words}>
      {icon && <Icon name={icon} size={16} />}
      {mark.points === null ? 'Requires grading' : points(mark.points, decimals)}
      {mark.points !== null && <span className="sr-only">{words}</span>}
    </TextLink>
  )
}

function Regraded({ saved, result, decimals }: { saved: boolean; result: Answer['quizzes']['regrade']; decimals: number }) {
  const { rows, count: all } = result
  const mark = (value: number | null) => (value === null ? 'None' : points(value, decimals))
  return (
    <section id="regraded" tabIndex={-1} aria-labelledby="regrade-heading" className="mb-5 scroll-mt-20 space-y-3 rounded-md border border-line bg-surface p-4 outline-none">
      <h3 id="regrade-heading" className="text-lg font-bold">
        {saved ? 'Regrade finished' : 'Dry run: nothing is saved yet'}
      </h3>
      {all === 0 ? (
        <p role="status">{saved ? 'No mark changed.' : 'No mark would change.'}</p>
      ) : (
        <>
          <p role="status">
            {count(all, 'mark')} {saved ? 'changed' : 'would change'}.
          </p>
          <Table
            label="Changed marks"
            head={['Name', 'Attempt', 'Question', 'Old mark', 'New mark'].map((label) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          >
            {rows.map((row) => (
              <tr key={`${row.name} ${row.attempt} ${row.question}`}>
                <th scope="row">{row.name}</th>
                <td>{row.attempt}</td>
                <td>{row.question}</td>
                <td>{mark(row.from)}</td>
                <td>{mark(row.to)}</td>
              </tr>
            ))}
          </Table>
          {all > rows.length && <p className="text-sm text-muted">The list shows the first {rows.length}.</p>}
        </>
      )}
    </section>
  )
}

function Delete({ activityId, attempts, done }: { activityId: number; attempts: number[]; done: () => void }) {
  const toasts = told((many: number) => `${count(many, 'attempt')} deleted.`)
  const remove = useMutation(
    trpc.quizzes.deleteAttempts.mutationOptions({
      ...toasts,
      onSuccess: (many, sent) => {
        toasts.onSuccess(many, sent)
        done()
      },
    }),
  )
  return (
    <>
      <p>The answers, marks and comments in them are gone for good. The grades follow from the attempts that are left.</p>
      <ModalButtons>
        <ModalClose>
          <Button>Cancel</Button>
        </ModalClose>
        <Button variant="danger" busy={remove.isPending} onClick={() => remove.mutate({ activityId, attempts })}>
          Delete
        </Button>
      </ModalButtons>
    </>
  )
}
