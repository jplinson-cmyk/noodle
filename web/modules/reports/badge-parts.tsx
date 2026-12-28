import type { ReactNode } from 'react'
import { cx, Icon, PageHeader } from '../../ui/index.ts'
import { CourseHeader, InCourse } from '../people/parts.tsx'
import { adminCrumbs } from '../site/crumbs.ts'

/** Decoration: the name of the badge always stands beside it. className sets the size. */
export const BadgePicture = ({ url, className }: { url: string | null; className: string }) =>
  url ? (
    <img src={url} alt="" className={cx('shrink-0 object-contain', className)} />
  ) : (
    <span aria-hidden="true" className={cx('flex shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-content', className)}>
      <Icon name="trophy" className="size-1/2" />
    </span>
  )

/** Where the badges of this course, or of the site, are listed. */
export const listOf = (course: { id: number } | null) => (course ? `/courses/${course.id}/badges` : '/admin/badges')

/** The title of a page about badges of a course or of the site. Without a title it is the list itself. */
export function BadgeHeader({ course, title, actions }: { course: { id: number; code: string } | null; title?: string; actions?: ReactNode }) {
  if (course) {
    return (
      <>
        <InCourse courseId={course.id} />
        <CourseHeader course={course} title={title ?? 'Badges'} within={title ? [{ label: 'Badges', to: listOf(course) }] : []} actions={actions} />
      </>
    )
  }
  const crumbs = adminCrumbs('General', 'Site badges')
  return (
    <PageHeader
      title={title ?? 'Site badges'}
      breadcrumbs={title ? [...crumbs.slice(0, -1), { label: 'Site badges', to: listOf(null) }, { label: title }] : crumbs}
      actions={actions}
    />
  )
}
