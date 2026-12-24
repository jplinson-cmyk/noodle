import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { FILTERS, type Filter, timeRemaining } from '../../../shared/assignments.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { usePageTitle } from '../../app/start.ts'
import { Alert, Avatar, Badge, Button, Card, EmptyState, Load, Menu, MenuItem, Select, useList } from '../../ui/index.ts'
import { MarkPanel } from './mark-panel.tsx'
import { Comments, Status, Version } from './parts.tsx'

export type Marking = Answer['assignments']['grader']
export type Target = { submissionId: number } | { activityId: number; key: string }

/** One student at a time: the work on the left, the mark on the right. It fills the window, without bar or drawers. */
export default function Grader() {
  const { participant } = useParams()
  const [activityId, submissionId] = [useNumber('activity'), useNumber('submission')]
  const target: Target = participant === undefined ? { submissionId } : { activityId, key: participant }
  const [{ show }, setList] = useList({ show: 'all' })
  const asked = JSON.stringify(target)
  const page = useQuery(
    trpc.assignments.grader.queryOptions(
      { target, show: show as Filter },
      // gcTime: never a mark or a version from an earlier visit, because somebody else may have marked since.
      // Another filter changes the arrows, and what is typed has to stay. Another student is another page.
      { gcTime: 0, placeholderData: (before, query) => (query && JSON.stringify(query.queryKey).includes(asked) ? before : undefined) },
    ),
  )
  return (
    // This page has no frame around it that keeps a message away from the edge.
    <div className={page.data ? undefined : 'p-6'}>
      <Load query={page} whole>
        {(data) => <Page key={asked} data={data} show={show in FILTERS ? show : 'all'} onShow={(show) => setList({ show })} />}
      </Load>
    </div>
  )
}

function Page({ data, show, onShow }: { data: Marking; show: string; onShow: (show: string) => void }) {
  const { activity, student, work, others } = data
  usePageTitle(`Marking: ${activity.title}`)
  // Work that arrives while somebody writes about the version before it must not take the form away. Saving then says so.
  const [canMark] = useState(data.newest === null)
  const remaining = work && timeRemaining(data.deadline, work.submittedAt)
  return (
    <div className="flex min-h-screen flex-col lg:h-screen">
      <a href="#main" className="sr-only z-50 rounded-sm bg-accent px-4 py-2 text-accent-foreground focus:not-sr-only focus:fixed focus:start-4 focus:top-4">
        Skip to content
      </a>
      <Top data={data} show={show} onShow={onShow} />
      <main id="main" tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none lg:flex-row">
        {/* "relative" keeps text for screen readers inside the scroll areas, or the whole page would scroll too. */}
        <section aria-label="Submission" className="relative min-w-0 flex-1 space-y-6 p-4 lg:overflow-y-auto lg:p-6">
          <div className="flex flex-wrap items-center gap-3">
            {!data.hidesNames && <Avatar name={student.name} picture={student.picture} />}
            <h1 tabIndex={-1} className="text-2xl/7 font-bold wrap-anywhere outline-none">
              {student.name}
            </h1>
            {student.group && <Badge>{student.group}</Badge>}
            <Status of={student} takesWork={data.takesWork} />
          </div>
          {remaining && <p className="text-muted">{remaining.text}</p>}
          {work === null ? (
            <EmptyState icon="document" title="No submission">
              You can still give a grade and feedback.
            </EmptyState>
          ) : (
            <>
              {data.newest !== null && (
                <Alert tone="warning">
                  The student has sent a newer version.{' '}
                  <Link to={`/submissions/${data.newest}`} className="font-bold underline">
                    Open the newest version
                  </Link>
                </Alert>
              )}
              <Card className="space-y-4">
                <h2 className="text-xl/6 font-bold">{others.length > 0 ? `Version ${work.number}` : 'Submitted work'}</h2>
                <Version version={work} />
                <Previews files={work.files} />
              </Card>
              {others.map((version) => (
                <details key={version.id} className="rounded-md border border-line bg-surface p-4">
                  <summary className="cursor-pointer font-bold">Version {version.number}</summary>
                  <div className="mt-4">
                    <Version version={version} />
                  </div>
                </details>
              ))}
              <Card>
                <h2 className="mb-2 text-xl/6 font-bold">Submission comments</h2>
                <Comments submissionId={work.id} />
              </Card>
            </>
          )}
        </section>
        <section aria-label="Grading" className="flex w-full shrink-0 flex-col border-t border-line bg-surface lg:w-[28rem] lg:border-s lg:border-t-0">
          {canMark ? <MarkPanel data={data} show={show} /> : <p className="p-4 text-muted">Only the newest version can be graded.</p>}
        </section>
      </main>
    </div>
  )
}

export const withShow = (path: string, show: string) => (show === 'all' ? path : `${path}?show=${show}`)

/** Where one is, and the way to the other students. */
function Top({ data: { activity, course, student, students, place, filters }, show, onShow }: { data: Marking; show: string; onShow: (show: string) => void }) {
  const at = (key: string | undefined) => (key === undefined ? undefined : withShow(`/activities/${activity.id}/grader/${key}`, show))
  const [before, after] = [at(students[place - 1]?.key), at(students[place + 1]?.key)]
  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-surface px-4 py-2">
      <Button variant="ghost" icon="x-mark" to={`/activities/${activity.id}/submissions`} aria-label="Close the grader" />
      <div className="min-w-0 flex-1">
        <Link to={`/activities/${activity.id}`} className="block truncate font-bold text-accent-content hover:underline">
          {activity.title}
        </Link>
        <Link to={`/courses/${course.id}`} className="block truncate text-sm text-muted hover:underline">
          {course.title}
        </Link>
      </div>
      <nav aria-label="Students" className="flex w-full flex-wrap items-center gap-2 lg:w-auto">
        <Button icon="chevron-left" disabled={!before} to={before} aria-label="Previous student" />
        <Menu
          className="max-h-96"
          trigger={
            <Button iconEnd="chevron-down">
              {place + 1} of {students.length}
            </Button>
          }
        >
          {students.map(({ key, name }) => (
            <MenuItem key={key} to={at(key)} current={key === student.key}>
              {name}
            </MenuItem>
          ))}
        </Menu>
        <Button icon="chevron-right" disabled={!after} to={after} aria-label="Next student" />
        <Select
          hideLabel
          size="sm"
          className="w-auto"
          label="Which students to go through"
          options={filters.map((key) => ({ value: key, label: FILTERS[key] }))}
          value={show}
          onChange={onShow}
        />
      </nav>
    </header>
  )
}

/** Pictures and PDF files can be read here. The first one is open. */
const Previews = ({ files }: { files: NonNullable<Marking['work']>['files'] }) =>
  files
    .filter(({ kind }) => kind === 'image' || kind === 'pdf')
    .map(({ id, name, url, kind }, index) => (
      <details key={id} open={index === 0}>
        <summary className="cursor-pointer text-accent-content wrap-anywhere">Preview of {name}</summary>
        {kind === 'pdf' ? (
          <iframe src={url} title={name} loading="lazy" className="mt-2 h-[75vh] w-full rounded-md border border-line" />
        ) : (
          <img src={url} alt={name} loading="lazy" className="mt-2 max-w-full rounded-md border border-line" />
        )}
      </details>
    ))
