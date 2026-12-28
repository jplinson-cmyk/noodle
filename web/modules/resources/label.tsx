import { Navigate } from 'react-router'

/** Its page is its place on the course page. */
export default function Label({ activityId, courseId }: { activityId: number; courseId: number }) {
  return <Navigate to={`/courses/${courseId}#activity-${activityId}`} replace />
}
