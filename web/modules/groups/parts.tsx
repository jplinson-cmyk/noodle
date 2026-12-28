import type { ReactNode } from 'react'
import { CourseNav } from '../../app/course.tsx'
import { PageHeader, Table, Tabs } from '../../ui/index.ts'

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

/** On a phone the cells of a row stand below each other, each with the name of its column. */
const Cell = ({ column, children }: { column: string; children: ReactNode }) => (
  <td className="wrap-anywhere max-md:py-0 max-md:last:pb-3">
    <span className="text-muted md:hidden">{column}: </span>
    {children}
  </td>
)

/** Groups with the people in them. count: how many of the rows are groups. groupings: left out where they say nothing. */
export function GroupTable({ label, count, rows }: { label: string; count: number; rows: { id: string | number; name: string; groupings?: string; people: string[] }[] }) {
  const grouped = rows.some((row) => row.groupings !== undefined)
  return (
    <Table
      label={label}
      head={
        <>
          <th scope="col">Groups ({count})</th>
          {grouped && (
            <th scope="col" className="max-md:sr-only">
              Groupings
            </th>
          )}
          <th scope="col" className="max-md:sr-only">
            Group members
          </th>
          <th scope="col" className="max-md:sr-only">
            User count
          </th>
        </>
      }
    >
      {rows.map(({ id, name, groupings, people }) => (
        <tr key={id} className="max-md:grid">
          <th scope="row" className="wrap-anywhere max-md:pb-0 max-md:font-semibold">
            {name}
          </th>
          {grouped && <Cell column="Groupings">{groupings}</Cell>}
          <Cell column="Group members">{listed(people, '-')}</Cell>
          <Cell column="User count">{people.length}</Cell>
        </tr>
      ))}
    </Table>
  )
}
