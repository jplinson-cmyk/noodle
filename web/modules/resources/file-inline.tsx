import { FileFacts, useOnCoursePage } from './parts.tsx'

export default function FileOnCoursePage({ activityId, courseId }: { activityId: number; courseId: number }) {
  const facts = useOnCoursePage(courseId).data?.facts.find((one) => one.id === activityId)
  return facts && <FileFacts facts={facts} />
}
