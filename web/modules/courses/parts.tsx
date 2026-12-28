import type { UseQueryResult } from '@tanstack/react-query'
import type { ComponentProps, ReactNode } from 'react'
import { useNumber } from '../../app/address.ts'
import { CourseNav } from '../../app/course.tsx'
import { useFrame } from '../../app/frame.tsx'
import { Load, PageHeader, Select } from '../../ui/index.ts'

/** A page about a course: its title, the way back and the menu of the course around it. crumb: when the way back has another name for it. */
export function CoursePage<Data extends { code: string }>({
  title,
  crumb = title,
  about,
  actions,
  query,
  children,
}: {
  title: string
  crumb?: string
  about?: string
  actions?: ReactNode
  query: UseQueryResult<Data, any>
  children: (data: Data) => ReactNode
}) {
  const courseId = useNumber('course')
  useFrame({ courseId: query.data && courseId })
  return (
    <Load query={query} whole>
      {(data) => (
        <>
          <PageHeader
            title={title}
            breadcrumbs={[{ label: 'My courses', to: '/my/courses' }, { label: data.code, to: `/courses/${courseId}` }, { label: crumb }]}
            actions={actions}
          >
            {about}
          </PageHeader>
          <CourseNav courseId={courseId} />
          {children(data)}
        </>
      )}
    </Load>
  )
}

/** A choice between two words for a field that is on or off. */
export const YesNo = ({
  value,
  onChange,
  words: [yes, no] = ['Yes', 'No'],
  ...rest
}: Omit<ComponentProps<typeof Select>, 'value' | 'onChange' | 'options'> & { value?: boolean; onChange?: (value: boolean) => void; words?: [yes: string, no: string] }) => (
  <Select {...rest} options={{ yes, no }} value={value ? 'yes' : 'no'} onChange={(chosen: string) => onChange?.(chosen === 'yes')} />
)
