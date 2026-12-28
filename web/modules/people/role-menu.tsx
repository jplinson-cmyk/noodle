import { useCourse } from '../../app/course.tsx'
import { MenuItem } from '../../ui/index.ts'

/** In the menu of the person while they are in a course. The menu of the course knows who may. */
export default function RoleMenu({ courseId }: { courseId: number }) {
  const page = `/courses/${courseId}/switch-role`
  return useCourse(courseId).data?.menu.some((item) => item.url === page) ? <MenuItem to={page}>Switch role to...</MenuItem> : null
}
