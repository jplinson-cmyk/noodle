import { useQuery } from '@tanstack/react-query'
import type { RoleToTry } from '../../../shared/people.ts'
import { rolesToTry } from '../../../shared/people.ts'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { useFrame } from '../../app/frame.tsx'
import { Alert, Button, Card, Load } from '../../ui/index.ts'
import { CourseHeader } from './parts.tsx'
import { useReturn } from './role-strip.tsx'

const about: Record<RoleToTry, string> = {
  student: 'Sees what is open to the class, without your editing and marking tools.',
  assistant: 'Marks work and sees hidden items, but cannot change the course.',
  guest: 'Reads the course without being in it.',
}

/** A teacher looks at the course the way somebody else sees it. */
export default function SwitchRole() {
  const courseId = useNumber('course')
  const query = useQuery(trpc.people.roles.queryOptions({ courseId }))
  useFrame({ courseId: query.data && courseId })
  const start = useReturn(courseId)
  return (
    <Load query={query} whole>
      {({ course, trying }) => (
        <>
          <CourseHeader course={course} title="Switch role" />
          <div className="flex flex-col items-start gap-6">
            {trying && (
              <Alert className="w-full">
                <p>You see this course as: {rolesToTry[trying]}.</p>
                <Button variant="primary" size="sm" className="mt-2" busy={start.isPending} onClick={() => start.mutate({ courseId, role: null })}>
                  Return to my normal role
                </Button>
              </Alert>
            )}
            <p className="max-w-3xl">
              Look at this course the way someone else sees it. This changes nothing for other people, and work you do while trying out a role is not saved. For a real test, use a
              separate student account.
            </p>
            <ul className="flex w-full max-w-3xl flex-col gap-3">
              {(Object.entries(rolesToTry) as [RoleToTry, string][]).map(([role, label]) => (
                <li key={role}>
                  <Card className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <h2 className="text-lg font-bold">{label}</h2>
                      <p className="text-muted">{about[role]}</p>
                    </div>
                    <Button aria-label={`Switch to ${label}`} disabled={trying === role || start.isPending} onClick={() => start.mutate({ courseId, role })}>
                      Switch
                    </Button>
                  </Card>
                </li>
              ))}
            </ul>
            <Button to={`/courses/${courseId}`}>Cancel</Button>
          </div>
        </>
      )}
    </Load>
  )
}
