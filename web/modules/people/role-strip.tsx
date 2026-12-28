import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { rolesToTry } from '../../../shared/people.ts'
import { api, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { useCurrentFrame } from '../../app/frame.tsx'
import { Alert, TextLink } from '../../ui/index.ts'

/** Above every page of a course: that somebody tries out a role, or reads as a guest. Being on every page, it also notes the visit. */
export default function RoleStrip({ courseId }: { courseId: number }) {
  useVisit(courseId)
  const { trying, guest, canJoin } = useQuery(trpc.people.standing.queryOptions({ courseId }, { staleTime: 30_000 })).data ?? {}
  const back = useReturn(courseId)
  if (trying) {
    return (
      <Alert tone="warning" className="mb-4">
        Viewing as {rolesToTry[trying]}.{' '}
        <button type="button" disabled={back.isPending} onClick={() => back.mutate({ courseId, role: null })} className="ms-2 rounded-sm font-semibold underline">
          Return to my normal role
        </button>
      </Alert>
    )
  }
  if (!guest) return null
  return (
    <Alert className="mb-4">
      You are reading this course as a guest.{' '}
      {canJoin && (
        <TextLink to={`/courses/${courseId}/join`} className="font-semibold text-current underline">
          Enrol me
        </TextLink>
      )}
    </Alert>
  )
}

/** Switches to a role, or back to one's own, and shows the course that way. */
export function useReturn(courseId: number) {
  const navigate = useNavigate()
  return useMutation(trpc.people.switchRole.mutationOptions({ ...told, onSuccess: () => navigate(`/courses/${courseId}`) }))
}

/** "Last access to course" goes by the page of the course and those of its activities. */
function useVisit(courseId: number) {
  const { pathname } = useLocation()
  const { activityId } = useCurrentFrame()
  // While the next page loads, the frame still has the course and the activity of the one before, which do not go with this address.
  const visited = pathname === `/courses/${courseId}` ? null : pathname === `/activities/${activityId}` ? activityId : undefined
  useEffect(() => {
    // Nobody misses a visit that could not be noted.
    if (visited !== undefined) api.people.visit.mutate({ courseId, activityId: visited }).catch(() => {})
  }, [visited, courseId])
}
