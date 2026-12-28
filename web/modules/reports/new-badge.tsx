import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { Load } from '../../ui/index.ts'
import { BadgeForm } from './badge-form.tsx'
import { BadgeHeader } from './badge-parts.tsx'

/** For a course at /courses/:course/badges/create, for the site at /admin/badges/create. */
export default function NewBadge() {
  const inCourse = useParams().course !== undefined
  const courseId = useNumber('course')
  const query = useQuery(trpc.reports.newBadge.queryOptions({ courseId: inCourse ? courseId : null }))
  const navigate = useNavigate()
  return (
    <Load query={query} whole>
      {({ course, choices, values }) => (
        <>
          <BadgeHeader course={course} title="Add a new badge" />
          <BadgeForm course={course} values={values} choices={choices} created={(id) => navigate(`/badges/${id}/edit`, { replace: true })} />
        </>
      )}
    </Load>
  )
}
