import type { ReactNode } from 'react'
import { ago } from '../../../shared/people.ts'
import { showTime } from '../../../shared/time.ts'
import { CourseNav } from '../../app/course.tsx'
import { told } from '../../app/failure.ts'
import { useFrame } from '../../app/frame.tsx'
import { useClock } from '../../app/start.ts'
import { Button, type Crumb, ModalButtons, ModalClose, PageHeader, Submit, TextLink, toast } from '../../ui/index.ts'

/** For a button that works at once: says what was done, or what went wrong. */
export const act = <Input,>(done: string | ((input: Input) => string)) => ({
  ...told,
  onSuccess: (_: unknown, input: Input) => toast(typeof done === 'string' ? done : done(input), 'success'),
})

/** "1 person enrolled." */
export const people = (count: number): string => (count === 1 ? '1 person' : `${count} people`)

export const tellSkipped = (names: string[]) => {
  if (names.length > 0) toast(`Skipped because you may not change them: ${names.join(', ')}.`)
}

/** The title of a page of a course, the way back and the menu of the course. */
export const CourseHeader = ({ course, title, within = [], actions }: { course: { id: number; code: string }; title: string; within?: Crumb[]; actions?: ReactNode }) => (
  <>
    <PageHeader
      title={title}
      breadcrumbs={[{ label: 'My courses', to: '/my/courses' }, { label: course.code, to: `/courses/${course.id}` }, ...within, { label: title }]}
      actions={actions}
    />
    <CourseNav courseId={course.id} />
  </>
)

/** Keeps the course around a page about somebody in it. */
export function InCourse({ courseId }: { courseId: number }) {
  useFrame({ courseId })
  return null
}

/** The end of a form in a dialog. */
export const FormButtons = ({ children = 'Save changes' }: { children?: string }) => (
  <ModalButtons>
    <ModalClose>
      <Button>Cancel</Button>
    </ModalClose>
    <Submit>{children}</Submit>
  </ModalButtons>
)

/** Something that was chosen, with a button to take it away again. */
export const Chip = ({ label, remove, onRemove }: { label: string; remove: string; onRemove: () => void }) => (
  <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-accent-soft ps-3 text-sm text-accent-content">
    <span className="min-w-0 truncate">{label}</span>
    <Button size="xs" variant="ghost" icon="x-mark" className="size-7 rounded-full text-current" aria-label={remove} onClick={onRemove} />
  </span>
)

/** "3 days ago", with the exact time for who points at it. */
export function Ago({ value, never }: { value: string | null; never: string }) {
  const { zone, clock } = useClock()
  if (!value) return never
  return (
    <time dateTime={value} title={showTime(value, zone, clock)}>
      {ago(value)}
    </time>
  )
}

export const Links = ({ links }: { links: { label: string; url: string }[] }) => (
  <ul className="flex flex-col gap-1.5">
    {links.map(({ label, url }) => (
      <li key={url} className="wrap-anywhere">
        <TextLink to={url}>{label}</TextLink>
      </li>
    ))}
  </ul>
)

/** ?course=4. What is no number is asked for as 0, which is a 404, and not the profile without a course. */
export const courseInAddress = (address: URLSearchParams): number | null => {
  const text = address.get('course')
  if (!text) return null
  return /^\d{1,15}$/.test(text) ? Number(text) : 0
}
