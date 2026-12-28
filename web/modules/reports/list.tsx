import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { useFrame } from '../../app/frame.tsx'
import { Load } from '../../ui/index.ts'
import { CourseHeader } from '../people/parts.tsx'

/** The reports of a course. */
export default function Reports() {
  const courseId = useNumber('course')
  const query = useQuery(trpc.reports.frame.queryOptions({ courseId }))
  useFrame({ courseId: query.data && courseId })
  return (
    <Load query={query} whole>
      {({ code, reports }) => (
        <>
          <CourseHeader course={{ id: courseId, code }} title="Reports" />
          <ul className="max-w-3xl divide-y divide-line overflow-hidden rounded-md border border-line bg-surface">
            {reports.map(({ label, url }) => (
              <li key={url}>
                <Link to={url} className="block px-4 py-3 text-accent-content hover:bg-sunk-strong hover:underline">
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </Load>
  )
}
