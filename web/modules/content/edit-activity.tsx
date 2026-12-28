import { useQuery } from '@tanstack/react-query'
import { Navigate } from 'react-router'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { ActivityIcon, Load, PageHeader, Tabs } from '../../ui/index.ts'
import { ActivityForm } from './activity-form.tsx'

export default function EditActivity() {
  const activityId = useNumber('activity')
  const page = useQuery(trpc.content.editForm.queryOptions({ activityId }))
  const start = useQuery(trpc.core.activity.queryOptions({ activityId }))
  // Its add-on is turned off, so there is no form for it.
  if (start.data?.type.missing) return <Navigate to={`/activities/${activityId}`} replace />
  return (
    <Load query={page} whole>
      {(page) => (
        <Load query={start} whole>
          {({ title, type, course, tabs }) => (
            <ActivityForm
              key={activityId}
              page={page}
              activityId={activityId}
              header={
                <>
                  <PageHeader
                    title={`Edit ${title}`}
                    icon={<ActivityIcon icon={type.icon} category={type.category} />}
                    breadcrumbs={[
                      { label: course.code, to: `/courses/${course.id}` },
                      { label: title, to: page.type.showsInline ? `/courses/${course.id}` : `/activities/${activityId}` },
                      { label: 'Settings' },
                    ]}
                  />
                  {!page.type.showsInline && <Tabs label="Activity" items={tabs} />}
                </>
              }
            />
          )}
        </Load>
      )}
    </Load>
  )
}
