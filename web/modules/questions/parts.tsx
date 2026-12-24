import type { UseQueryResult } from '@tanstack/react-query'
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { useNumber } from '../../app/address.ts'
import { CourseNav, useCourse } from '../../app/course.tsx'
import { failure } from '../../app/failure.ts'
import { useFrame } from '../../app/frame.tsx'
import { type Crumb, Load, type Option, PageHeader, Tabs, toast } from '../../ui/index.ts'

/** A number after the question mark, or null. */
export function useParam(name: string): number | null {
  const text = useSearchParams()[0].get(name)
  return text && /^\d{1,15}$/.test(text) ? Number(text) : null
}

/** For a button that works at once: says how it went. */
export const told = <Result, Sent = unknown>(message: string | ((result: Result, sent: Sent) => string)) => ({
  onSuccess: (result: Result, sent: Sent) => toast(typeof message === 'string' ? message : message(result, sent), 'success'),
  onError: (error: unknown) => toast(failure(error).message, 'danger'),
})

/** For changes where the server says what it did. */
export const says = told<{ message: string }>(({ message }) => message)
/** The same for a form, which shows by itself what is wrong. */
export const formSays = { onSuccess: says.onSuccess }

/** For a field that is saved as soon as it changes: it shows the new value at once, and the old one again when saving failed. */
export function useSavedAtOnce<Value>(saved: Value, save: (value: Value, options: { onError: () => void }) => void) {
  const [value, setValue] = useState(saved)
  useEffect(() => setValue(saved), [saved])
  const onChange = (next: Value) => {
    setValue(next)
    save(next, { onError: () => setValue(saved) })
  }
  return { value, onChange }
}

/** Asked once: news from the server must not write over what somebody is typing. */
export const once = { staleTime: 'static', gcTime: 0 } as const

/** A page of the question bank of the course in the address. crumbs: what comes after the bank, or after the quiz somebody came from. */
export function BankPage<Data>({
  query,
  title,
  tabTitle,
  crumbs,
  icon,
  about,
  tabs = true,
  quiz,
  children,
}: {
  query: UseQueryResult<Data, any>
  title: string
  tabTitle?: string
  crumbs?: Crumb[]
  icon?: ReactNode
  about?: ReactNode
  tabs?: boolean
  quiz?: { id: number; title: string } | null
  children: (data: Data) => ReactNode
}) {
  const courseId = useNumber('course')
  const course = useCourse(courseId || undefined)
  useFrame({ courseId: course.data?.id })
  const bank = `/courses/${courseId}/questions`
  const above = quiz ? { label: quiz.title, to: `/activities/${quiz.id}/questions` } : { label: 'Question bank', to: crumbs ? bank : null }
  return (
    <Load query={query} whole>
      {(data) => (
        <>
          <PageHeader
            title={title}
            tabTitle={tabTitle}
            icon={icon}
            breadcrumbs={[{ label: 'My courses', to: '/my/courses' }, { label: course.data?.code ?? '', to: `/courses/${courseId}` }, above, ...(crumbs ?? [])]}
          >
            {about}
          </PageHeader>
          {tabs && (
            <>
              <CourseNav courseId={courseId} />
              <Tabs
                label="Question bank"
                items={[
                  { label: 'Questions', url: bank },
                  { label: 'Categories', url: `${bank}/categories` },
                  { label: 'Import', url: `${bank}/import` },
                  { label: 'Export', url: `${bank}/export` },
                ]}
              />
            </>
          )}
          {children(data)}
        </>
      )}
    </Load>
  )
}

/** The categories for a menu: what is inside another stands further in. */
export const categoryOptions = (categories: { id: number; name: string; depth: number; count: number }[]): Option[] =>
  categories.map(({ id, name, depth, count }) => ({ value: id, label: `${'\u00a0\u00a0\u00a0'.repeat(depth)}${name} (${count})` }))

/** Tags in use that fit what is being typed in a list with commas. */
export function TagOffers({ all, value, onChange }: { all: string[]; value: string; onChange: (tags: string) => void }) {
  const parts = value.split(',').map((tag) => tag.trim().toLowerCase())
  const last = parts.at(-1) ?? ''
  const typed = all.includes(last) ? '' : last
  const offers = all.filter((tag) => !parts.includes(tag) && tag.includes(typed)).slice(0, 12)
  if (!offers.length) return null
  return (
    <fieldset className="flex flex-wrap items-center gap-2 text-sm" aria-label="Tags already in use">
      <span className="text-muted">In use:</span>
      {offers.map((tag) => (
        <button
          key={tag}
          type="button"
          aria-label={`Add tag ${tag}`}
          onClick={() => onChange([...(typed ? parts.slice(0, -1) : parts).filter(Boolean), tag].join(', '))}
          className="rounded-full border border-line-strong bg-surface px-3 py-1 hover:bg-sunk-strong"
        >
          {tag}
        </button>
      ))}
    </fieldset>
  )
}

/** A thing that moves in a list loses the focus, and somebody with a keyboard wants to press again. Give it the id of the button. */
export function useKeepFocus(list: unknown) {
  const pressed = useRef<string>(null)
  useLayoutEffect(() => {
    const element = pressed.current && document.getElementById(pressed.current)
    if (element) element.focus()
    // A new thing has a name to type over.
    if (element instanceof HTMLInputElement) element.select()
    pressed.current = null
  }, [list])
  return pressed
}
