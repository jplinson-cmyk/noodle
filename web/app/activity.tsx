import { type UseQueryResult, useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import type { ActivityStart } from '../../shared/start.ts'
import { ActivityIcon, Badge, Load, PageHeader, Tabs } from '../ui/index.ts'
import { trpc } from './api.ts'
import { useFrame } from './frame.tsx'

/**
 * Around every page of one activity, those of its type for staff too: where it stands, its title and the tabs. query is what the page itself
 * shows, and its data goes to children. heading names a page under the activity, such as "Submissions"; the activity itself has none.
 */
export function ActivityPage<Data>({
  activityId,
  query,
  heading = null,
  hideTitle,
  children,
}: {
  activityId: number
  query: UseQueryResult<Data, any>
  heading?: string | null
  /** Keeps the title for screen readers only. */
  hideTitle?: boolean
  children: (data: Data, activity: ActivityStart) => ReactNode
}) {
  const start = useQuery(trpc.core.activity.queryOptions({ activityId }))
  useFrame({ courseId: start.data?.course.id, activityId })
  return (
    <Load query={query} whole>
      {(data) => (
        <Load query={start} whole>
          {(activity) => {
            const { title, type, course, section } = activity
            return (
              <>
                <PageHeader
                  title={title}
                  tabTitle={heading ? `${heading}: ${title}` : title}
                  hideTitle={hideTitle}
                  icon={<ActivityIcon icon={type.icon} category={type.category} />}
                  breadcrumbs={[
                    { label: course.code, to: `/courses/${course.id}` },
                    { label: section.title, to: `/courses/${course.id}?section=${section.id}` },
                    { label: title, to: heading && `/activities/${activityId}` },
                    ...(heading ? [{ label: heading }] : []),
                  ]}
                  actions={activity.isStaff && !activity.isVisible && <Badge icon="eye-slash">Hidden from students</Badge>}
                />
                {activity.tabs.length > 0 && <Tabs label="Activity" items={activity.tabs} />}
                {heading && <h2 className="mb-4 text-2xl/7 font-bold wrap-anywhere">{heading}</h2>}
                {children(data, activity)}
              </>
            )
          }}
        </Load>
      )}
    </Load>
  )
}
