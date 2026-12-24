import { useQuery } from '@tanstack/react-query'
import { timeRemaining } from '../../../shared/assignments.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Button, FileList, Load, Time } from '../../ui/index.ts'
import { Fact, Facts } from './parts.tsx'
import { StudentWork } from './student.tsx'

/** What stands on the page of the activity: a summary for staff, the own work for a student. */
export default function AssignmentHome({ activityId }: { activityId: number }) {
  const home = useQuery(trpc.assignments.home.queryOptions({ activityId }))
  return (
    <Load query={home}>
      {({ files, summary, student }) => (
        <div className="space-y-6">
          <FileList files={files} />
          {summary && <Summary activityId={activityId} summary={summary} />}
          {student && <StudentWork activityId={activityId} student={student} />}
        </div>
      )}
    </Load>
  )
}

function Summary({ activityId, summary }: { activityId: number; summary: NonNullable<Answer['assignments']['home']['summary']> }) {
  const remaining = timeRemaining(summary.dueAt, null)
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button to={`/activities/${activityId}/submissions`}>See submissions</Button>
        {summary.first !== null && (
          <Button variant="primary" to={`/activities/${activityId}/grader/${summary.first}`}>
            Grade
          </Button>
        )}
        {summary.links.map(({ label, url }) => (
          <Button key={url} variant="ghost" to={url}>
            {label}
          </Button>
        ))}
      </div>
      <section aria-labelledby="grading-summary" className="space-y-3">
        <h2 id="grading-summary" className="text-2xl/7 font-bold">
          Grading summary
        </h2>
        <Facts>
          <Fact name="Hidden from students">{summary.isVisible ? 'No' : 'Yes'}</Fact>
          <Fact name="Students">{summary.students}</Fact>
          <Fact name={summary.byGroup ? 'Groups that submitted' : 'Submitted'}>{summary.submitted}</Fact>
          <Fact name="Needs grading">{summary.toMark}</Fact>
          {summary.dueAt && (
            <Fact name="Due date">
              <Time value={summary.dueAt} />
            </Fact>
          )}
          {remaining && <Fact name="Time remaining">{remaining.text}</Fact>}
          {summary.remindAt && (
            <Fact name="Remind me to grade by">
              <Time value={summary.remindAt} />
            </Fact>
          )}
        </Facts>
      </section>
    </>
  )
}
