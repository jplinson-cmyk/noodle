import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { Navigate, useNavigate } from 'react-router'
import { type Answer, trpc } from '../../app/api.ts'
import { useCurrentPerson, useSite } from '../../app/start.ts'
import { Button, Card, cx, EmptyState, Heading, Input, Load, Markdown, PageHeader, Pagination, TextLink, useList } from '../../ui/index.ts'

type Front = NonNullable<Answer['home']['front']>

/** The first page of the site, for everybody. An administrator chooses its parts. */
export default function FrontPage() {
  const site = useSite()
  const person = useCurrentPerson()
  const [{ page }] = useList({ page: 1 })
  const front = useQuery(trpc.home.front.queryOptions({ page: Math.max(1, page) }, { placeholderData: keepPreviousData }))
  // Everyone has to log in here.
  if (front.data === null) return <Navigate to="/login" replace />

  return (
    <>
      <PageHeader
        title={site.name}
        actions={
          person ? (
            <Button variant="primary" to="/dashboard">
              Go to dashboard
            </Button>
          ) : (
            site.registrationOpen && <Button to="/register">Create an account</Button>
          )
        }
      />
      <Load query={front}>
        {(shown) => (
          <div className="space-y-8">
            {shown?.parts.map((part) => {
              if (part === 'summary') return <Summary key={part} text={shown.summary} />
              if (part === 'search') return <Search key={part} />
              if (part === 'categories') return <Categories key={part} categories={shown.categories} />
              return <Courses key={part} courses={shown.courses} />
            })}
            {site.supportEmail && (
              // A phone has the same link in the footer.
              <p className="text-sm text-muted max-md:hidden">
                Need help?{' '}
                <TextLink href={`mailto:${site.supportEmail}`} className="underline">
                  {site.supportEmail}
                </TextLink>
              </p>
            )}
          </div>
        )}
      </Load>
    </>
  )
}

function Summary({ text }: { text: string | null }) {
  const { registrationOpen } = useSite()
  const person = useCurrentPerson()
  if (text?.trim()) {
    return (
      <Card>
        <Markdown text={text} />
      </Card>
    )
  }
  return (
    <Card>
      <p>Your courses, work and marks in one place.{!person && ' Log in to open your courses.'}</p>
      {!person && !registrationOpen && <p className="mt-2 text-muted">Need an account? Ask your teacher or administrator.</p>}
    </Card>
  )
}

function Search() {
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const go = (event: FormEvent) => {
    event.preventDefault()
    navigate(`/courses?${new URLSearchParams(search.trim() ? { search: search.trim() } : {})}`)
  }
  return (
    <search>
      <form onSubmit={go} className="flex flex-wrap items-end gap-2">
        <Input label="Search courses" type="search" maxLength={100} value={search} onChange={setSearch} className="min-w-0 flex-1 sm:max-w-sm" />
        <Button type="submit">Search</Button>
      </form>
    </search>
  )
}

function Categories({ categories }: { categories: Front['categories'] }) {
  if (!categories.length) return null
  return (
    <section aria-label="Course categories">
      <Heading className="mb-4 text-2xl/7">Course categories</Heading>
      <ul className="divide-y divide-line rounded-md border border-line bg-surface">
        {categories.map(({ id, name, depth, courses }) => (
          <li key={id}>
            <TextLink to={`/courses?category=${id}`} className="flex justify-between gap-4 px-4 py-3 hover:bg-sunk-strong hover:no-underline">
              <span className="min-w-0 wrap-anywhere" style={{ paddingInlineStart: `${depth * 1.5}rem` }}>
                {name}
              </span>
              <span className="shrink-0 text-muted">
                {courses} {courses === 1 ? 'course' : 'courses'}
              </span>
            </TextLink>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Courses({ courses }: { courses: Front['courses'] }) {
  if (!courses) return null
  return (
    <section aria-label="Available courses">
      <Heading className="mb-4 text-2xl/7">Available courses</Heading>
      {courses.total === 0 ? (
        <EmptyState icon="book-open" title="No courses are open yet." />
      ) : (
        <>
          <ul className="grid gap-4 sm:grid-cols-2 md:grid-cols-3">
            {courses.rows.map(({ id, title, category, summary }) => (
              <li key={id} className={cx('card relative flex flex-col overflow-hidden rounded-md border border-line bg-surface hover:border-accent-content')}>
                <span
                  aria-hidden="true"
                  className="h-28"
                  style={{ background: `repeating-linear-gradient(45deg, transparent 0 18px, rgb(255 255 255 / .12) 18px 36px) hsl(${(id * 47) % 360} 40% 45%)` }}
                />
                <span className="flex flex-1 flex-col gap-1 p-4">
                  <span className="text-sm text-muted">{category}</span>
                  <TextLink to={`/courses/${id}`} className="font-bold wrap-anywhere after:absolute after:inset-0">
                    {title}
                  </TextLink>
                  {summary && <span className="line-clamp-3 text-sm text-muted">{summary}</span>}
                </span>
              </li>
            ))}
          </ul>
          <Pagination page={courses.page} perPage={courses.perPage} total={courses.total} />
        </>
      )}
    </section>
  )
}
