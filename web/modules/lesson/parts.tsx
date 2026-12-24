import { type UseQueryResult, useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useParams } from 'react-router'
import { trpc } from '../../app/api.ts'
import { useFrame } from '../../app/frame.tsx'
import { ActivityIcon, Load, PageHeader, Tabs } from '../../ui/index.ts'

/** A number in the address. Anything else is 0, which the server does not know. */
export function useNumber(name: string): number {
  const text = useParams()[name] ?? ''
  return /^\d{1,15}$/.test(text) ? Number(text) : 0
}

export const count = (number: number, one: string, more = `${one}s`): string => `${number} ${number === 1 ? one : more}`

/** A page of a lesson: where it stands, the pages for staff, and under them what the query gives. tabTitle: for the window, when the lesson has no heading here. */
export function LessonPage<Data>({
  activityId,
  query,
  heading,
  tabTitle = heading,
  children,
}: {
  activityId: number
  query: UseQueryResult<Data, any>
  heading: string | null
  tabTitle?: string | null
  children: (data: Data) => ReactNode
}) {
  const top = useQuery(trpc.lesson.header.queryOptions({ activityId }))
  useFrame({ courseId: top.data?.course.id, activityId })
  return (
    <Load query={query} whole>
      {(data) => (
        <Load query={top} whole>
          {({ title, icon, category, course, section, links }) => (
            <>
              <PageHeader
                title={title}
                tabTitle={tabTitle ? `${tabTitle}: ${title}` : title}
                icon={<ActivityIcon icon={icon} category={category} />}
                breadcrumbs={[
                  { label: course.code, to: `/courses/${course.id}` },
                  { label: section.title, to: `/courses/${course.id}?section=${section.id}` },
                  { label: title, to: `/activities/${activityId}` },
                  ...(heading ? [{ label: heading }] : []),
                ]}
              />
              {links.length > 0 && <Tabs label="Activity" items={links} />}
              {heading && <h2 className="mb-4 text-2xl/7 font-bold wrap-anywhere">{heading}</h2>}
              {children(data)}
            </>
          )}
        </Load>
      )}
    </Load>
  )
}

/** Names with their values beside each other. */
export const Facts = ({ facts, className = 'text-xl/6 font-bold' }: { facts: Record<string, ReactNode>; className?: string }) => (
  <dl className="flex flex-wrap gap-x-10 gap-y-3">
    {Object.entries(facts).map(([name, value]) => (
      <div key={name}>
        <dt className="text-sm text-muted">{name}</dt>
        <dd className={className}>{value}</dd>
      </div>
    ))}
  </dl>
)
