import { type QueryFilters, useQuery } from '@tanstack/react-query'
import type { ComponentType, ReactNode } from 'react'
import { useNumber } from '../../app/address.ts'
import { type Answer, queryClient, trpc } from '../../app/api.ts'
import { CourseNav, useCourse } from '../../app/course.tsx'
import { useFrame } from '../../app/frame.tsx'
import { Problem } from '../../app/problem.tsx'
import { Button, Load, Menu, MenuItem, MenuLabel, PageHeader, Select, useList } from '../../ui/index.ts'

type About = Answer['gradebook']['about']

/** Asked once: news from the server must not write over what somebody is typing. */
export const once = { staleTime: 'static', gcTime: 0 } as const

/** After a change everything is asked for again already. This waits until these queries have their answer. */
export const caughtUp = (queries: QueryFilters) => queryClient.invalidateQueries(queries, { cancelRefetch: false })

/** The course around a page of its gradebook. Without a heading it is the first of them. */
export function CoursePage({ heading, tabTitle = heading, isStaff, children }: { heading?: string; tabTitle?: string; isStaff: boolean; children: ReactNode }) {
  const courseId = useNumber('course')
  const course = useCourse(courseId)
  // Assistants may not change the course, and still type marks in Edit mode.
  useFrame({ courseId: course.data?.id, canEdit: isStaff || undefined })
  return (
    <Load query={course} whole>
      {({ title, code }) => (
        <>
          <PageHeader
            title={title}
            tabTitle={`${tabTitle}: ${title}`}
            breadcrumbs={[
              { label: 'My courses', to: '/my/courses' },
              { label: code, to: `/courses/${courseId}` },
              ...(heading ? [{ label: 'Grades', to: `/courses/${courseId}/${isStaff ? 'grades' : 'my-grades'}` }, { label: heading }] : [{ label: 'Grades' }]),
            ]}
          />
          <CourseNav courseId={courseId} />
          <div className="space-y-4">{children}</div>
        </>
      )}
    </Load>
  )
}

/** What a page of staff gets. group: null for everyone. */
export type StaffProps = About & { courseId: number; group: number | null }

/** A page of staff, with the menu to the others. manages: only for those who decide what is in the gradebook. */
export function StaffPage({
  heading,
  manages,
  actions,
  page: Page,
}: {
  heading: string
  manages?: boolean
  actions?: (props: { courseId: number; canManage: boolean }) => ReactNode
  page: ComponentType<StaffProps>
}) {
  const courseId = useNumber('course')
  const about = useQuery(trpc.gradebook.about.queryOptions({ courseId }))
  const [{ group }] = useList({ group: 0 })
  return (
    <Load query={about} whole>
      {({ canManage, groups }) =>
        manages && !canManage ? (
          <Problem failure={{ status: 403, message: '', fields: {} }} />
        ) : (
          <CoursePage heading={heading} isStaff>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <PageMenu courseId={courseId} heading={heading} canManage={canManage} />
              {actions && <div className="flex flex-wrap gap-2">{actions({ courseId, canManage })}</div>}
            </div>
            {/* A group that is gone is no choice any more. */}
            <Page courseId={courseId} canManage={canManage} groups={groups} group={groups.some((one) => one.id === group) ? group : null} />
          </CoursePage>
        )
      }
    </Load>
  )
}

const view = {
  '': 'Grader report',
  '/history': 'Grade history',
  '/summary': 'Grade summary',
  '/outcomes': 'Learning outcomes',
  '/single': 'Single view',
  '/user': 'User report',
}
const setup = { '/setup': 'Gradebook setup', '/letters': 'Grade letters', '/scales': 'Scales' }
const files = { '/import': 'Import', '/export-options': 'Export' }

export function PageMenu({ courseId, heading, canManage }: { courseId: number; heading: string; canManage: boolean }) {
  const links = (group: string, pages: Record<string, string>) => (
    <>
      <MenuLabel>{group}</MenuLabel>
      {Object.entries(pages).map(([path, label]) => (
        <MenuItem key={path} to={`/courses/${courseId}/grades${path}`} current={label === heading}>
          {label}
        </MenuItem>
      ))}
    </>
  )
  return (
    <div>
      <h2 className="sr-only">{heading}</h2>
      <Menu
        align="start"
        trigger={
          <Button iconEnd="chevron-down" aria-label={`${heading}. Open another gradebook page`}>
            {heading}
          </Button>
        }
      >
        {links('View', view)}
        {canManage && links('Setup', setup)}
        {links('More', canManage ? files : { '/export-options': files['/export-options'] })}
      </Menu>
    </div>
  )
}

export function GroupSelect({ groups, group }: Pick<StaffProps, 'groups' | 'group'>) {
  const [, setList] = useList({ group: 0, page: 1 })
  return (
    groups.length > 0 && (
      <Select
        className="w-full sm:w-60"
        label="Group"
        empty="All participants"
        options={groups.map(({ id, name }) => ({ value: id, label: name }))}
        value={group}
        onChange={(group: number | null) => setList({ group: group ?? 0 })}
      />
    )
  )
}

export const decimalOptions = [0, 1, 2, 3, 4, 5].map((number) => ({ value: number, label: String(number) }))

/** The words of a scale for a menu. The value is the place in the scale, as the server wants it typed. */
export const wordOptions = (words: string[] | null) => (words ?? []).map((word, index) => ({ value: String(index + 1), label: word }))

/** "Out of 10", or from a minimum that is not 0. */
export const rangeWords = ({ min_points, max_points }: { min_points: number; max_points: number }, of = 'Out of', from = 'From') =>
  min_points === 0 ? `${of} ${max_points}` : `${from} ${min_points} to ${max_points}`

/** Further in for each category around it, at most six steps so it still fits a phone. */
export const indent = (depth: number, start = 0) => ({ paddingInlineStart: `${start + Math.min(depth, 6) * 1.25}rem` })

/** The way back from a page of the site administration. */
export const siteCrumbs = (label: string) => [{ label: 'Site administration', to: '/admin' }, { label: 'Grades', to: '/admin?tab=grades' }, { label }]
