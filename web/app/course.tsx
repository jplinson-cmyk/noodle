import { skipToken, useQuery } from '@tanstack/react-query'
import { Tabs } from '../ui/tabs.tsx'
import { trpc } from './api.ts'

/** Name, menu and whether this person may change it. Undefined asks nothing. */
export const useCourse = (courseId: number | undefined) => useQuery(trpc.core.course.queryOptions(courseId === undefined ? skipToken : { courseId }, { staleTime: 30_000 }))

/** The row of links of a course. Put it straight after the page header of a page of the course. */
export function CourseNav({ courseId }: { courseId: number }) {
  const { data } = useCourse(courseId)
  // As high as the row will be, so the page does not jump.
  return data ? <Tabs items={data.menu} label="Course" /> : <div className="mb-4 h-13 border-b border-line" />
}
