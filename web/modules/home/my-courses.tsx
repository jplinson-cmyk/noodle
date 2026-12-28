import { useQuery } from '@tanstack/react-query'
import { trpc } from '../../app/api.ts'
import { Button, Load, PageHeader } from '../../ui/index.ts'
import CourseOverview from './course-overview.tsx'

export default function MyCourses() {
  const page = useQuery(trpc.home.myCourses.queryOptions())
  return (
    <Load query={page} whole>
      {({ canCreate }) => (
        <>
          <PageHeader
            title="My courses"
            actions={
              <>
                {canCreate && (
                  <Button variant="primary" to="/courses/create">
                    Create a course
                  </Button>
                )}
                <Button to="/courses">All courses</Button>
              </>
            }
          />
          <CourseOverview />
        </>
      )}
    </Load>
  )
}
