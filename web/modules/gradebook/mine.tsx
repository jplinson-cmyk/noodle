import { useQuery } from '@tanstack/react-query'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { Button, EmptyState, Heading, Load } from '../../ui/index.ts'
import { CoursePage } from './parts.tsx'
import { ReportTable } from './report.tsx'

/** A student's own marks in one course. */
export default function Mine() {
  const courseId = useNumber('course')
  const grades = useQuery(trpc.gradebook.mine.queryOptions({ courseId }))
  return (
    <Load query={grades} whole>
      {({ rows, isKept, percent, markedShare }) => (
        <CoursePage heading="User report" tabTitle="My grades" isStaff={false}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Heading>User report</Heading>
            <Button to="/grades">Grades in all my courses</Button>
          </div>
          {rows.length === 0 ? (
            <EmptyState icon="chart-bar" title="No grades yet">
              Marks appear here once your teacher releases them.
            </EmptyState>
          ) : (
            <>
              <p>
                {isKept ? (
                  'Your totals appear once all your grades are released.'
                ) : percent === null ? (
                  'Nothing that counts towards your total has been marked yet.'
                ) : (
                  <>
                    Total so far: <strong>{percent}</strong>. {markedShare} of the released work is marked. Work without a mark is not counted yet.
                  </>
                )}
              </p>
              <ReportTable rows={rows} />
            </>
          )}
        </CoursePage>
      )}
    </Load>
  )
}
