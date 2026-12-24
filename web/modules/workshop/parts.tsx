import { type UseQueryResult, useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useParams } from 'react-router'
import { groupModeLabels } from '../../../shared/course.ts'
import type { Strategy } from '../../../shared/workshop.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { useFrame } from '../../app/frame.tsx'
import { ActivityIcon, Badge, FileList, Load, Markdown, PageHeader, Select, Tabs, Time } from '../../ui/index.ts'

/** A number in the address. Anything else is 0, which the server does not know. */
export function useNumber(name: string): number {
  const text = useParams()[name] ?? ''
  return /^\d{1,15}$/.test(text) ? Number(text) : 0
}

/** A page behind the workshop: its title leads back, staff get the other pages beside it. here: what this page is called. */
export function WorkshopPage<Data>({
  activityId,
  query,
  here,
  tabTitle = (name) => name,
  children,
}: {
  activityId: number
  query: UseQueryResult<Data, any>
  here: (data: Data) => string
  tabTitle?: (here: string, title: string) => string
  children: (data: Data) => ReactNode
}) {
  const top = useQuery(trpc.workshop.header.queryOptions({ activityId }))
  useFrame({ courseId: top.data?.course.id, activityId })
  return (
    <Load query={query} whole>
      {(data) => (
        <Load query={top} whole>
          {({ title, icon, category, course, section, links }) => (
            <>
              <PageHeader
                title={title}
                tabTitle={tabTitle(here(data), title)}
                icon={<ActivityIcon icon={icon} category={category} />}
                breadcrumbs={[
                  { label: course.code, to: `/courses/${course.id}` },
                  { label: section.title, to: `/courses/${course.id}?section=${section.id}` },
                  { label: title, to: `/activities/${activityId}` },
                  { label: here(data) },
                ]}
              />
              {links.length > 0 && <Tabs label={title} items={links} />}
              <div className="space-y-6">{children(data)}</div>
            </>
          )}
        </Load>
      )}
    </Load>
  )
}

export const LateBadge = () => <Badge tone="warning">Late</Badge>

export const pointsText = (points: number): string => `${points} ${points === 1 ? 'point' : 'points'}`

/** One piece of work to read. */
export function Work({ work }: { work: Answer['workshop']['submission']['work'] }) {
  const id = `work-${work.id}`
  return (
    <article className="space-y-4" aria-labelledby={id}>
      <div>
        <h3 id={id} className="text-lg font-bold wrap-anywhere text-ink">
          {work.title}
        </h3>
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
          {work.example ? (
            <Badge>Example</Badge>
          ) : (
            <>
              <span>by {work.author}</span>
              <span>
                handed in <Time value={work.submitted_at} />
              </span>
              {work.late && <LateBadge />}
            </>
          )}
        </p>
      </div>
      {work.body && <Markdown text={work.body} className="wrap-anywhere" />}
      <FileList files={work.files} />
    </article>
  )
}

type Submission = Answer['workshop']['submission']
export type Criterion = Submission['criteria'][number]
type Filled = Pick<Submission['assessments'][number], 'answers' | 'feedback'>

/** One filled-in assessment form to read. */
export const FilledForm = ({ strategy, criteria, filled }: { strategy: Strategy; criteria: Criterion[]; filled: Filled }) => (
  <dl className="divide-y divide-line rounded-md border border-line">
    {criteria.map((criterion) => {
      const answer = filled.answers[criterion.id]
      return (
        <div key={criterion.id} className="space-y-2 px-4 py-3">
          <dt className="font-semibold text-ink">
            <Markdown text={criterion.description} />
          </dt>
          <dd className="space-y-2">
            {answer && <Given strategy={strategy} criterion={criterion} points={answer.points ?? 0} level={answer.level} />}
            {answer?.comment && <Markdown text={answer.comment} className="wrap-anywhere" />}
          </dd>
        </div>
      )
    })}
    {filled.feedback && (
      <div className="space-y-2 px-4 py-3">
        <dt className="font-semibold text-ink">Overall feedback</dt>
        <dd>
          <Markdown text={filled.feedback} className="wrap-anywhere" />
        </dd>
      </div>
    )}
  </dl>
)

function Given({ strategy, criterion, points, level }: { strategy: Strategy; criterion: Criterion; points: number; level: number | null }) {
  if (strategy === 'comments') return null
  if (strategy === 'errors') return <p>{points > 0 ? criterion.yes_label : criterion.no_label}</p>
  if (strategy === 'rubric') {
    return (
      <p>
        {criterion.levels.find((one) => one.id === level)?.definition} <span className="text-muted">({pointsText(points)})</span>
      </p>
    )
  }
  return (
    <p>
      Grade: {points} of {criterion.max_points} {criterion.weight > 1 && <span className="text-muted">(weight {criterion.weight})</span>}
    </p>
  )
}

/** Which group a list shows. Nothing when the workshop has no groups. */
export function GroupPicker({ groups: { mode, options, chosen, everyone }, onChange }: { groups: Answer['workshop']['report']['groups']; onChange: (group: number) => void }) {
  if (mode === 'none') return null
  if (options.length === 0) return mode === 'separate' && !everyone && <p className="text-muted">You are not in a group.</p>
  return (
    <Select
      className="max-w-xs"
      label={groupModeLabels[mode]}
      empty={everyone ? 'All participants' : 'All my groups'}
      options={options.map(({ id, name }) => ({ value: id, label: name }))}
      value={chosen}
      onChange={(group: number | null) => onChange(group ?? 0)}
    />
  )
}
