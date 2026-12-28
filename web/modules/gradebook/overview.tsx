import { useQuery } from '@tanstack/react-query'
import { trpc } from '../../app/api.ts'
import { Button, EmptyState, Heading, Load, PageHeader, Table, TextLink } from '../../ui/index.ts'

/** The grades of one person in all their courses, and the gradebooks they mark in. */
export default function Overview() {
  const courses = useQuery(trpc.gradebook.overview.queryOptions())
  return (
    <>
      <PageHeader title="Grades" />
      <Load query={courses}>
        {({ studying, marking }) => (
          <div className="space-y-8">
            {studying.length + marking.length === 0 && (
              <EmptyState icon="academic-cap" title="No grades yet" actions={<Button to="/courses">Go to courses</Button>}>
                Grades appear here for the courses you study or teach. Open any other gradebook from its course page.
              </EmptyState>
            )}
            {studying.length > 0 && (
              <section className="space-y-3">
                <Heading>Courses you study</Heading>
                <Table
                  label="Courses you study"
                  head={
                    <>
                      <th scope="col">Course</th>
                      <th scope="col">Total so far</th>
                      <th scope="col">Released work marked</th>
                    </>
                  }
                >
                  {studying.map((course) => (
                    <tr key={course.id}>
                      <th scope="row">
                        <TextLink to={`/courses/${course.id}/my-grades`}>{course.title}</TextLink>
                      </th>
                      <td className="tabular-nums">{course.percent}</td>
                      <td className="tabular-nums">{course.markedShare}</td>
                    </tr>
                  ))}
                </Table>
              </section>
            )}
            {marking.length > 0 && (
              <section className="space-y-3">
                <Heading>Courses you mark</Heading>
                <Table
                  label="Courses you mark"
                  head={
                    <>
                      <th scope="col">Course</th>
                      <th scope="col">Code</th>
                    </>
                  }
                >
                  {marking.map((course) => (
                    <tr key={course.id}>
                      <th scope="row">
                        <TextLink to={`/courses/${course.id}/grades`}>{course.title}</TextLink>
                      </th>
                      <td>{course.code}</td>
                    </tr>
                  ))}
                </Table>
              </section>
            )}
          </div>
        )}
      </Load>
    </>
  )
}
