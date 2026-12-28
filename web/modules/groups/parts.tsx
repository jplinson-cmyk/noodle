import { CourseNav } from '../../app/course.tsx'
import { PageHeader, Tabs } from '../../ui/index.ts'

/** Title, way back, menu of the course, and Groups | Groupings | Overview. tab: the current one, when the page is not the tab itself. */
export function GroupsHeader({ course, title, tabTitle, tab = title }: { course: { id: number; code: string }; title: string; tabTitle?: string; tab?: string }) {
  const at = `/courses/${course.id}`
  const tabs = [
    { label: 'Groups', url: `${at}/groups` },
    { label: 'Groupings', url: `${at}/groupings` },
    { label: 'Overview', url: `${at}/groups/overview` },
  ]
  return (
    <>
      <PageHeader
        title={title}
        tabTitle={tabTitle}
        breadcrumbs={[
          { label: 'My courses', to: '/my/courses' },
          { label: course.code, to: at },
          ...(title === 'Groups' ? [{ label: title }] : [{ label: 'Groups', to: `${at}/groups` }, { label: title }]),
        ]}
      />
      <CourseNav courseId={course.id} />
      <Tabs label="Groups" items={tabs.map((one) => ({ ...one, current: one.label === tab }))} />
    </>
  )
}

export const listed = (names: string[], none: string): string => names.join(', ') || none
