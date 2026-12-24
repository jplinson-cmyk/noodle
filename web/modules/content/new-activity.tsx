import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { ActivityIcon, Load, PageHeader } from '../../ui/index.ts'
import { ActivityForm } from './activity-form.tsx'

export default function NewActivity() {
  const { type: key = '' } = useParams()
  const input = { courseId: useNumber('course'), sectionId: useNumber('section'), type: key }
  const page = useQuery(trpc.content.newForm.queryOptions(input))
  return (
    <Load query={page} whole>
      {(page) => {
        const { type, course } = page
        const title = `Add ${type.label}`
        return (
          <ActivityForm
            key={`${input.sectionId} ${key}`}
            page={page}
            activityId={null}
            header={
              <PageHeader
                title={title}
                icon={<ActivityIcon icon={type.icon} category={type.category} />}
                breadcrumbs={[{ label: course.code, to: `/courses/${course.id}` }, { label: title }]}
              />
            }
          />
        )
      }}
    </Load>
  )
}
