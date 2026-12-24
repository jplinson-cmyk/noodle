import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { showPercent, showSpan } from '../../../shared/lesson.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Button, Card, EmptyState, ErrorText, Pagination, Segments, Select, Table, TextLink, Time, toast, useList } from '../../ui/index.ts'
import { count, Facts } from './parts.tsx'

type Overview = Answer['lesson']['attempts']
type Questions = Answer['lesson']['questions']
const reports = { attempts: 'Overview', questions: 'Questions in detail' }

/** Who did the lesson, and how the questions went. */
export default function Reports() {
  const activityId = useNumber('activity')
  const [list, setList] = useList({ report: 'attempts', group: 0, page: 1 })
  const byPage = list.report === 'questions'
  const asked = { activityId, group: list.group || null }
  // What was there stays until the new numbers come.
  const kept = { placeholderData: keepPreviousData }
  const overview = useQuery(trpc.lesson.attempts.queryOptions({ ...asked, page: Math.max(1, list.page) }, { ...kept, enabled: !byPage }))
  const questions = useQuery(trpc.lesson.questions.queryOptions(asked, { ...kept, enabled: byPage }))

  const top = ({ groups, summary }: Overview | Questions): ReactNode => (
    <>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
        <Segments label="Report" value={byPage ? 'questions' : 'attempts'} options={reports} onChange={(report) => setList({ report })} />
        {groups.length > 0 && (
          <Select
            label="Group"
            empty="Everyone"
            className="w-full max-w-xs"
            options={groups.map(({ id, name }) => ({ value: id, label: name }))}
            value={list.group || null}
            onChange={(group: number | null) => setList({ group: group ?? 0 })}
          />
        )}
        <Button
          icon="arrow-down-tray"
          download
          href={`/activities/${activityId}/lesson/reports/download?${new URLSearchParams({ report: list.report, ...(list.group ? { group: String(list.group) } : {}) })}`}
        >
          Export to CSV
        </Button>
      </div>
      <div className="mb-6">
        <Facts
          facts={{
            'Finished attempts': summary.count,
            'Average score': showPercent(summary.average),
            'Highest score': showPercent(summary.highest),
            'Lowest score': showPercent(summary.lowest),
            'Average time': showSpan(summary.time),
            'Longest time': showSpan(summary.longest),
            'Shortest time': showSpan(summary.shortest),
          }}
        />
      </div>
    </>
  )

  return byPage ? (
    <ActivityPage activityId={activityId} query={questions} heading="Reports">
      {(data) => (
        <>
          {top(data)}
          <QuestionList questions={data.questions} />
        </>
      )}
    </ActivityPage>
  ) : (
    <ActivityPage activityId={activityId} query={overview} heading="Reports">
      {(data) => (
        <>
          {top(data)}
          <Students activityId={activityId} data={data} page={Math.max(1, list.page)} />
        </>
      )}
    </ActivityPage>
  )
}

function Students({ activityId, data: { students, total, perPage, mayDelete }, page }: { activityId: number; data: Overview; page: number }) {
  const remove = useMutation(trpc.lesson.deleteAttempt.mutationOptions({ onSuccess: () => toast('Attempt deleted.', 'success') }))
  if (total === 0) return <EmptyState icon="users" title="No students here" />
  return (
    <>
      <ErrorText className="mb-4">{remove.error?.message}</ErrorText>
      <Table
        label="Attempts"
        head={
          <>
            <th scope="col">Student</th>
            <th scope="col">Attempts</th>
          </>
        }
      >
        {students.map(({ id, name, attempts }) => (
          <tr key={id}>
            <th scope="row">{name}</th>
            <td>
              {attempts.length === 0 && <span className="text-muted">-</span>}
              {attempts.map(({ id: attemptId, started_at, finished_at, percent }) => (
                <div key={attemptId} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <TextLink to={`/activities/${activityId}/lesson/attempts/${attemptId}`}>
                    <span className="sr-only">Attempt by {name}: </span>
                    {!finished_at ? 'Not finished' : percent === null ? 'No score yet' : showPercent(percent)}
                  </TextLink>
                  <Time value={started_at} />
                  {finished_at && <span className="text-muted">{showSpan((new Date(finished_at).getTime() - new Date(started_at).getTime()) / 1000)}</span>}
                  {mayDelete && (
                    <Button
                      size="sm"
                      variant="ghost"
                      icon="trash"
                      aria-label={`Delete the attempt by ${name}`}
                      confirm="Delete this attempt with its answers? You cannot get it back."
                      onClick={() => remove.mutate({ activityId, attemptId })}
                    />
                  )}
                </div>
              ))}
            </td>
          </tr>
        ))}
      </Table>
      <Pagination page={page} perPage={perPage} total={total} />
    </>
  )
}

const QuestionList = ({ questions }: { questions: Questions['questions'] }) =>
  questions.length === 0 ? (
    <EmptyState icon="map" title="This lesson has no questions" />
  ) : (
    <div className="space-y-4">
      {questions.map(({ id, title, essay, tries, right, answers }) => (
        <Card key={id}>
          <h3 className="text-xl/6 font-bold wrap-anywhere">{title}</h3>
          <p className="mt-1 text-sm text-muted">
            {count(tries, 'try', 'tries')}
            {tries > 0 && !essay && `, ${showPercent((100 * right) / tries)} right`}
          </p>
          {answers.length > 0 && (
            <ul className="mt-3 space-y-1">
              {answers.map(({ text, count }) => (
                <li key={text} className="flex justify-between gap-4">
                  <span className="min-w-0 wrap-anywhere">{text}</span>
                  <span className="shrink-0 tabular-nums">{count}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ))}
    </div>
  )
