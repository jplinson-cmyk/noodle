import type { UseQueryResult } from '@tanstack/react-query'
import { type ReactNode, useLayoutEffect, useRef } from 'react'
import { useParams, useSearchParams } from 'react-router'
import { CourseNav, useCourse } from '../../app/course.tsx'
import { failure } from '../../app/failure.ts'
import { useFrame } from '../../app/frame.tsx'
import { type Crumb, Load, type Option, PageHeader, Tabs, toast } from '../../ui/index.ts'

const numberOf = (text: string | null | undefined): number | null => (text && /^\d{1,15}$/.test(text) ? Number(text) : null)
/** A number in the address. Anything else is 0, which the server does not know. */
export const useNumber = (name: string): number => numberOf(useParams()[name]) ?? 0
/** A number after the question mark, or null. */
export function useParam(name: string): number | null {
  const [params] = useSearchParams()
  return numberOf(params.get(name))
}

/** For a button that works at once: says how it went. */
export const told = <Result,>(message: string | ((result: Result) => string)) => ({
  onSuccess: (result: Result) => toast(typeof message === 'string' ? message : message(result), 'success'),
  onError: (error: unknown) => toast(failure(error).message, 'danger'),
})

/** Asked once: news from the server must not write over what somebody is typing. */
export const once = { staleTime: 'static', gcTime: 0 } as const

/** A page of the question bank of the course in the address. crumbs: what comes after the bank. */
export function BankPage<Data>({
  query,
  title,
  tabTitle,
  crumbs,
  icon,
  about,
  tabs = true,
  children,
}: {
  query: UseQueryResult<Data, any>
  title: string
  tabTitle?: string
  crumbs?: Crumb[]
  icon?: ReactNode
  about?: ReactNode
  tabs?: boolean
  children: (data: Data) => ReactNode
}) {
  const courseId = useNumber('course')
  const course = useCourse(courseId || undefined)
  useFrame({ courseId: course.data?.id })
  const bank = `/courses/${courseId}/questions`
  return (
    <Load query={query} whole>
      {(data) => (
        <>
          <PageHeader
            title={title}
            tabTitle={tabTitle}
            icon={icon}
            breadcrumbs={[
              { label: 'My courses', to: '/my/courses' },
              { label: course.data?.code ?? '', to: `/courses/${courseId}` },
              ...(crumbs ? [{ label: 'Question bank', to: bank }, ...crumbs] : [{ label: 'Question bank' }]),
            ]}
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
  // biome-ignore lint/correctness/useExhaustiveDependencies: the focus goes back when the list has changed
  useLayoutEffect(() => {
    if (pressed.current) document.getElementById(pressed.current)?.focus()
    pressed.current = null
  }, [list])
  return pressed
}
