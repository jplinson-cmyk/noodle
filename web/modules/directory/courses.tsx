import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { counted, courseSorts, courseStates, moveCoursesForm } from '../../../shared/directory.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { failure, told } from '../../app/failure.ts'
import {
  Badge,
  Block,
  Button,
  Checkbox,
  cx,
  EmptyState,
  FieldGroup,
  Form,
  Load,
  Menu,
  MenuItem,
  MenuMore,
  MenuSeparator,
  Modal,
  ModalButtons,
  ModalClose,
  PageHeader,
  Pagination,
  SearchField,
  Select,
  Submit,
  toast,
  useForm,
  useList,
} from '../../ui/index.ts'
import { crumbs } from './parts.tsx'

type Branch = Answer['directory']['categories']['tree'][number]
type Course = Answer['directory']['courses']['list']['courses'][number]

const views = { both: 'Categories and courses', categories: 'Categories', courses: 'Courses' }
const start = { view: 'both', category: 0, search: '', status: '', sort: 'title', course: 0, page: 1 }

/** Site staff order the categories here, and the courses in them. */
export default function Courses() {
  const [list, setList] = useList(start)
  const tree = useQuery(trpc.directory.categories.tree.queryOptions())
  const view = list.view in views ? list.view : 'both'
  // A search looks everywhere.
  const everywhere = view === 'courses' || list.search !== ''
  return (
    <Load query={tree} whole>
      {(tree) => {
        const chosen = tree.find((branch) => branch.id === list.category) ?? tree[0]
        return (
          <>
            <PageHeader
              title="Manage courses and categories"
              breadcrumbs={crumbs('Courses', { label: 'Manage courses and categories' })}
              actions={<Select label="What to show" hideLabel size="sm" options={views} value={view} onChange={(view) => setList({ view })} />}
            />
            <div className={cx('grid items-start gap-4', view === 'both' && 'lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]')}>
              {view !== 'courses' && (
                <Categories
                  tree={tree}
                  current={everywhere ? null : (chosen?.id ?? null)}
                  onChoose={(category) => setList({ category, search: '', course: 0, view: view === 'categories' ? 'both' : view })}
                />
              )}
              {view !== 'categories' && <CoursesOf tree={tree} category={everywhere ? null : (chosen ?? null)} preset={chosen?.id} list={list} setList={setList} />}
            </div>
            {list.course > 0 && <Details key={list.course} courseId={list.course} />}
          </>
        )
      }}
    </Load>
  )
}

// ---- Categories

const orders = [
  ['Name, A to Z', 'name', false],
  ['Name, Z to A', 'name', true],
  ['ID number, ascending', 'idnumber', false],
  ['ID number, descending', 'idnumber', true],
] as const

/** Ways to sort what stands right inside a category; null for the top ones. */
function Orders({ categoryId }: { categoryId: number | null }) {
  const sort = useMutation(trpc.directory.categories.sort.mutationOptions({ ...told, onSuccess: () => toast('Categories sorted.', 'success') }))
  return orders.map(([label, by, descending]) => (
    <MenuItem key={label} onSelect={() => sort.mutate({ categoryId, by, descending })}>
      {label}
    </MenuItem>
  ))
}

function Categories({ tree, current, onChoose }: { tree: Branch[]; current: number | null; onChoose: (id: number) => void }) {
  const [doomed, setDoomed] = useState<Branch | null>(null)
  const { categories } = trpc.directory
  const move = useMutation(categories.move.mutationOptions(told))
  const show = useMutation(
    categories.show.mutationOptions({
      ...told,
      onSuccess: (_, { visible }) => toast(visible ? 'Category shown.' : 'Category hidden. Students cannot see its courses.', 'success'),
    }),
  )
  return (
    <Block
      title="Course categories"
      actions={
        <Menu
          trigger={
            <Button size="sm" variant="ghost" icon="bars-arrow-down">
              Sort
            </Button>
          }
        >
          <Orders categoryId={null} />
        </Menu>
      }
    >
      <Button size="sm" icon="plus" to="/admin/categories/create" className="mb-3">
        Create new category
      </Button>
      {tree.length === 0 ? (
        <EmptyState icon="folder" title="No categories yet">
          Every course needs a category.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-line">
          {tree.map((branch) => {
            const { id, name, depth, hidden, visible, courses, first, last } = branch
            return (
              <li key={id} className={cx('flex items-center gap-0.5 py-1', hidden && 'text-muted')} style={{ paddingInlineStart: `${Math.min(depth, 6) * 1.25}rem` }}>
                <button
                  type="button"
                  aria-current={id === current || undefined}
                  onClick={() => onChoose(id)}
                  className="flex min-h-10 min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 rounded-sm px-2 py-1 text-start wrap-anywhere hover:bg-sunk-strong aria-[current]:bg-accent-soft aria-[current]:font-bold"
                >
                  {depth > 0 && <span className="sr-only">Level {depth + 1}: </span>}
                  <span className="min-w-0">{name}</span>
                  {hidden && <Badge className="py-0.5 leading-tight! whitespace-normal!">{visible ? 'Hidden by the category around it' : 'Hidden'}</Badge>}
                  <span className="ms-auto shrink-0 text-sm font-normal text-muted tabular-nums">{counted(courses, 'course', 'courses')}</span>
                </button>
                <Button
                  size="sm"
                  variant="ghost"
                  icon="arrow-up"
                  aria-label={`Move ${name} up`}
                  disabled={first || move.isPending}
                  onClick={() => move.mutate({ categoryId: id, step: -1 })}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  icon="arrow-down"
                  aria-label={`Move ${name} down`}
                  disabled={last || move.isPending}
                  onClick={() => move.mutate({ categoryId: id, step: 1 })}
                />
                <Menu trigger={<Button size="sm" variant="ghost" icon="ellipsis-vertical" aria-label={`Actions for ${name}`} />}>
                  <MenuItem icon="pencil" to={`/admin/categories/${id}/edit`}>
                    Edit
                  </MenuItem>
                  <MenuItem icon="plus" to={`/admin/categories/create?parent=${id}`}>
                    Create subcategory
                  </MenuItem>
                  <MenuItem icon={visible ? 'eye-slash' : 'eye'} onSelect={() => show.mutate({ categoryId: id, visible: !visible })}>
                    {visible ? 'Hide' : 'Show'}
                  </MenuItem>
                  <MenuMore label="Sort subcategories" icon="bars-arrow-down">
                    <Orders categoryId={id} />
                  </MenuMore>
                  <MenuSeparator />
                  <MenuItem icon="trash" danger onSelect={() => setDoomed(branch)}>
                    Delete
                  </MenuItem>
                </Menu>
              </li>
            )
          })}
        </ul>
      )}
      {doomed && (
        <Modal
          title={`Delete the category ${doomed.name}?`}
          description="Its courses and subcategories move to the category you choose. An empty category needs no choice."
          open
          onOpenChange={() => setDoomed(null)}
        >
          <DeleteCategory doomed={doomed} tree={tree} done={() => setDoomed(null)} />
        </Modal>
      )}
    </Block>
  )
}

const intoForm = z.object({ into: z.number().nullable() })

function DeleteCategory({ doomed, tree, done }: { doomed: Branch; tree: Branch[]; done: () => void }) {
  const from = tree.findIndex((branch) => branch.id === doomed.id)
  const next = tree.findIndex((branch, i) => i > from && branch.depth <= doomed.depth)
  // Not itself, nor what is inside it.
  const others = tree.filter((_, i) => i < from || (next >= 0 && i >= next))
  const form = useForm(intoForm, trpc.directory.categories.remove.mutationOptions(), {
    values: { into: null },
    input: (values) => ({ categoryId: doomed.id, ...values }),
    saved: 'Category deleted.',
    done,
  })
  return (
    <Form form={form}>
      <Select label="Move contents to" empty="Nothing to move" options={others.map(({ id, path }) => ({ value: id, label: path }))} {...form.field('into')} />
      <ModalButtons>
        <ModalClose>
          <Button>Cancel</Button>
        </ModalClose>
        <Submit variant="danger">Delete</Submit>
      </ModalButtons>
    </Form>
  )
}

// ---- Courses

function CoursesOf({
  tree,
  category,
  preset,
  list,
  setList,
}: {
  tree: Branch[]
  /** Null: the courses of every category. */
  category: Branch | null
  preset: number | undefined
  list: Record<keyof typeof start, string | number>
  setList: (change: { search?: string; status?: string; sort?: string; course?: number; page?: number }) => void
}) {
  const filters = {
    category: category?.id ?? null,
    q: String(list.search).slice(0, 100),
    status: (list.status || null) as keyof typeof courseStates | null,
    sort: list.sort as keyof typeof courseSorts,
  }
  const page = Number(list.page) || 1
  const courses = useQuery(trpc.directory.courses.list.queryOptions({ ...filters, page }, { placeholderData: keepPreviousData }))
  return (
    <Block title={category ? `Courses in ${category.name}` : 'All courses'}>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <FieldGroup label="Search all courses" className="min-w-48 flex-1">
          <SearchField label="Search all courses" placeholder="" value={String(list.search)} onChange={(search) => setList({ search })} className="w-full" />
        </FieldGroup>
        <Select label="Status" options={courseStates} empty="All" value={filters.status} onChange={(status) => setList({ status: status ?? '' })} />
        <Select label="Sort by" options={courseSorts} value={filters.sort} onChange={(sort) => setList({ sort })} />
        <Button icon="plus" to={`/courses/create${preset ? `?category=${preset}` : ''}`}>
          Create new course
        </Button>
      </div>
      <Load query={courses}>
        {({ courses, total, perPage }) =>
          total === 0 ? (
            <EmptyState icon="book-open" title="No courses here">
              {list.search || list.status ? 'Change the search or the status.' : 'Create one, or choose another category.'}
            </EmptyState>
          ) : (
            // Courses that are no longer on the page must not be moved along.
            <Rows key={JSON.stringify([filters, page])} courses={courses} tree={tree} canMove={filters.status !== 'deleted'} onOpen={(course) => setList({ course, page })}>
              <Pagination page={page} perPage={perPage} total={total} />
            </Rows>
          )
        }
      </Load>
    </Block>
  )
}

function Rows({ courses, tree, canMove, onOpen, children }: { courses: Course[]; tree: Branch[]; canMove: boolean; onOpen: (id: number) => void; children: ReactNode }) {
  const form = useForm(moveCoursesForm, trpc.directory.courses.move.mutationOptions(), {
    // Nothing chosen yet, which the form refuses.
    values: { courses: [] as number[], category_id: null as unknown as number },
    // One that was hidden or deleted since it was ticked, and left the list, is not moved along.
    input: (values) => ({ ...values, courses: values.courses.filter((id) => courses.some((course) => course.id === id && !course.deleted_at)) }),
    saved: 'Courses moved.',
    done() {
      form.reset()
    },
  })
  const ticked = form.values.courses
  return (
    <>
      <ul className="divide-y divide-line">
        {courses.map((course) => (
          <Row
            key={course.id}
            course={course}
            ticked={ticked.includes(course.id)}
            onTick={(on) => form.set('courses', on ? [...ticked, course.id] : ticked.filter((id) => id !== course.id))}
            onOpen={() => onOpen(course.id)}
          />
        ))}
      </ul>
      {children}
      {canMove && (
        <Form form={form} className="mt-4 flex flex-wrap items-end gap-3 border-t border-line pt-4">
          <Select
            label="Move selected courses to"
            className="min-w-48 flex-1"
            empty="Choose a category"
            options={tree.map(({ id, path }) => ({ value: id, label: path }))}
            {...form.field('category_id')}
          />
          <Submit variant="default">Move</Submit>
        </Form>
      )}
    </>
  )
}

function Row({
  course: { id, title, code, is_published, hidden_by_category, deleted_at },
  ticked,
  onTick,
  onOpen,
}: {
  course: Course
  ticked: boolean
  onTick: (on: boolean) => void
  onOpen: () => void
}) {
  const { courses } = trpc.directory
  const restore = useMutation(courses.restore.mutationOptions({ ...told, onSuccess: () => toast('Course brought back.', 'success') }))
  const remove = useMutation(courses.remove.mutationOptions({ ...told, onSuccess: () => toast('Course deleted. Choose Deleted in the Status list to bring it back.', 'success') }))
  const show = useMutation(
    courses.show.mutationOptions({
      ...told,
      onSuccess: ({ waits }, { visible }) =>
        waits
          ? toast('Its category is hidden. The course shows as soon as the category does.')
          : toast(visible ? 'Course shown to students.' : 'Course hidden from students.', 'success'),
    }),
  )
  if (deleted_at) {
    return (
      <li className="flex flex-wrap items-center gap-2 py-2 text-muted">
        <span className="min-w-40 flex-1 wrap-anywhere">
          {title} <span className="text-sm">({code})</span>
        </span>
        <Badge tone="danger">Deleted</Badge>
        <Button size="sm" busy={restore.isPending} aria-label={`Bring back ${title}`} onClick={() => restore.mutate({ courseId: id })}>
          Bring back
        </Button>
      </li>
    )
  }
  return (
    <li className={cx('flex flex-wrap items-center gap-2 py-2', !is_published && 'text-muted')}>
      <Checkbox label={`Select ${title}`} hideLabel value={ticked} onChange={onTick} />
      <button type="button" onClick={onOpen} className="min-h-10 min-w-40 flex-1 rounded-sm px-1 text-start wrap-anywhere hover:underline">
        {title} <span className="text-sm text-muted">({code})</span>
      </button>
      {!is_published && <Badge>{hidden_by_category ? 'Hidden by its category' : 'Hidden'}</Badge>}
      <span className="flex">
        <Button size="sm" variant="ghost" icon="cog-6-tooth" to={`/courses/${id}/settings`} aria-label={`Edit settings of ${title}`} />
        <Button
          size="sm"
          variant="ghost"
          icon={is_published ? 'eye' : 'eye-slash'}
          busy={show.isPending}
          aria-label={`${is_published ? 'Hide' : 'Show'} ${title}`}
          onClick={() => show.mutate({ courseId: id, visible: !is_published })}
        />
        <Button
          size="sm"
          variant="ghost"
          icon="trash"
          busy={remove.isPending}
          aria-label={`Delete ${title}`}
          confirm={`Delete the course ${title}? People lose access. An administrator can bring it back.`}
          onClick={() => remove.mutate({ courseId: id })}
        />
      </span>
    </li>
  )
}

function Details({ courseId }: { courseId: number }) {
  const course = useQuery(trpc.directory.courses.details.queryOptions({ courseId }))
  // It opens under a list that can be longer than the window.
  const box = useRef<HTMLDivElement>(null)
  const ready = course.data !== undefined
  useEffect(() => {
    if (ready) box.current?.scrollIntoView({ block: 'nearest' })
  }, [ready])
  // Deleted a moment ago, or an old address.
  if (course.isError && failure(course.error).status === 404) return null
  return (
    <div ref={box} className="mt-4 scroll-mb-4">
      <Load query={course}>
        {({ id, title, code, id_number, category, is_published, people, sections, activities }) => (
          <Block title={title}>
            <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[auto_1fr] sm:gap-y-2">
              {Object.entries({
                'Short name': code,
                'ID number': id_number || '-',
                Category: category,
                'Shown to students': is_published ? 'Yes' : 'No',
                People: people,
                Sections: sections,
                Activities: activities,
              }).map(([label, value]) => (
                <div key={label} className="contents">
                  <dt className="font-bold max-sm:mt-1">{label}</dt>
                  <dd className="wrap-anywhere">{value}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-4 flex flex-wrap gap-2">
              {Object.entries({
                View: `/courses/${id}`,
                Edit: `/courses/${id}/settings`,
                'Enrolled users': `/courses/${id}/participants`,
                Backup: `/courses/${id}/backups`,
                Restore: '/admin/restore',
              }).map(([label, to]) => (
                <Button key={label} size="sm" to={to}>
                  {label}
                </Button>
              ))}
            </div>
          </Block>
        )}
      </Load>
    </div>
  )
}
