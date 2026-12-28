import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Badge, Button, Card, EmptyState, FieldGroup, Heading, Load, PageHeader, Pagination, SearchField, Select, Time, toast, useList } from '../../ui/index.ts'

type Status = '' | 'published' | 'draft' | 'deleted'
const statuses = { published: 'Published', draft: 'Draft', deleted: 'Deleted' }

export default function Catalogue() {
  const [list, setList] = useList({ search: '', category: 0, status: '', page: 1 })
  const { search, category, page } = list
  const status = (list.status in statuses ? list.status : '') as Status
  const courses = useQuery(trpc.courses.list.queryOptions({ search, category: category || null, status, page: Math.max(1, page) }, { placeholderData: keepPreviousData }))

  return (
    <Load query={courses} whole>
      {({ manages, categories, courses, perPage, total }) => (
        <div className="space-y-6">
          <PageHeader
            title="Courses"
            actions={
              manages && (
                <Button variant="primary" icon="plus" to="/courses/create">
                  Add a new course
                </Button>
              )
            }
          />
          <search className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <FieldGroup label="Search">
              <SearchField label="Search" placeholder="Title or code" value={search} onChange={(search) => setList({ search })} className="w-full" />
            </FieldGroup>
            <Select
              label="Category"
              options={categories}
              empty="All categories"
              value={category || null}
              onChange={(category: number | null) => setList({ category: category ?? 0 })}
            />
            {manages && (
              <Select
                label="Status"
                options={statuses}
                empty="Published and draft"
                value={status || null}
                onChange={(status: string | null) => setList({ status: status ?? '' })}
              />
            )}
          </search>

          {courses.length === 0 ? (
            <EmptyState icon="book-open" title="No courses found">
              {search || category || status ? 'Try a different search or filter.' : 'Courses you can open or join will appear here.'}
            </EmptyState>
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {courses.map((course) => (
                <li key={course.id}>
                  <Course {...course} />
                </li>
              ))}
            </ul>
          )}
          <Pagination page={page} perPage={perPage} total={total} />
        </div>
      )}
    </Load>
  )
}

function Course({ id, code, title, category, isDeleted, isPublished, role, teachers, summary, cover, canOpen, startsAt }: Answer['courses']['list']['courses'][number]) {
  const restore = useMutation(trpc.courses.restore.mutationOptions({ ...told, onSuccess: () => toast('Course restored.', 'success') }))
  return (
    <Card className="flex h-full flex-col gap-3">
      {cover && <img src={cover} alt="" loading="lazy" className="aspect-video w-full rounded-md object-cover" />}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm wrap-anywhere">{code}</span>
        {isDeleted ? <Badge tone="danger">Deleted</Badge> : !isPublished && <Badge tone="warning">Draft</Badge>}
        {role && <Badge tone="info">{role}</Badge>}
      </div>
      <div>
        <Heading level={2}>{title}</Heading>
        <p className="mt-1 text-sm text-muted">{category}</p>
        {teachers.length > 0 && <p className="text-sm text-muted">Taught by {teachers.join(', ')}</p>}
      </div>
      {summary && <p className="line-clamp-3 text-sm text-muted">{summary}</p>}
      <div className="mt-auto">
        {isDeleted ? (
          <Button aria-label={`Restore ${title}`} busy={restore.isPending} onClick={() => restore.mutate({ courseId: id })}>
            Restore
          </Button>
        ) : canOpen ? (
          <Button to={`/courses/${id}`} aria-label={`Open ${title}`}>
            Open
          </Button>
        ) : role ? (
          <p className="text-sm text-muted">
            Starts on <Time value={startsAt} />
          </p>
        ) : (
          <Button variant="primary" to={`/courses/${id}/join`} aria-label={`Join ${title}`}>
            Join
          </Button>
        )}
      </div>
    </Card>
  )
}
