import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { memo, useState } from 'react'
import { pageSizes, tableFilter } from '../../../shared/gradebook.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { useCourse } from '../../app/course.tsx'
import { useEditMode } from '../../app/edit-mode.ts'
import { told } from '../../app/failure.ts'
import {
  Avatar,
  Badge,
  Button,
  cx,
  EmptyState,
  Icon,
  InitialsBar,
  Load,
  Menu,
  MenuItem,
  Modal,
  Pagination,
  SearchField,
  Select,
  Table,
  TextLink,
  toast,
  useList,
} from '../../ui/index.ts'
import { DeleteItem, ItemActions, Lock, Release } from './actions.tsx'
import { type CellId, MarkCell, moveInColumn } from './cell.tsx'
import { ItemDialog } from './item-form.tsx'
import { MarkDetails } from './mark-dialog.tsx'
import { GroupSelect, rangeWords, StaffPage, type StaffProps } from './parts.tsx'

type Data = Answer['gradebook']['table']
export type Column = Data['columns'][number]
export type Student = Data['students'][number]
type Item = Extract<Column, { kind: 'item' }>
type Total = Extract<Column, { kind: 'total' }>

/** The name column stays put. A border of its own would scroll away with the table, so the line is drawn beside it. */
const stays = 'sticky start-0 z-10 after:absolute after:inset-y-0 after:-end-px after:border-e after:border-line'

export default () => (
  <StaffPage
    heading="Grader report"
    page={GraderReport}
    actions={({ courseId, canManage }) =>
      canManage && (
        <>
          <Button to={`/courses/${courseId}/grades/setup`}>Gradebook setup</Button>
          <ItemDialog
            courseId={courseId}
            itemId={null}
            trigger={
              <Button variant="primary" icon="plus">
                Add grade item
              </Button>
            }
          />
        </>
      )
    }
  />
)

const useTableList = () => useList({ search: '', first: '', last: '', sort: 'name', dir: 'asc', perPage: 25, page: 1 })
type List = ReturnType<typeof useTableList>[0]
type Change = ReturnType<typeof useTableList>[1]

/** The table with the marks of everyone: students down, grade items across. */
function GraderReport({ courseId, canManage, groups, group }: StaffProps) {
  const [list, setList] = useTableList()
  const editing = useEditMode()
  const { data: course } = useCourse(courseId)
  const [status, setStatus] = useState('')
  const [open, setOpen] = useState<CellId | null>(null)
  const [edited, setEdited] = useState<number | null>(null)
  // Whoever changes the address by hand gets the normal list.
  const filter = tableFilter.parse(list)
  const table = useQuery(trpc.gradebook.table.queryOptions({ courseId, group, ...filter }, { placeholderData: keepPreviousData }))
  const collapse = useMutation(trpc.gradebook.collapse.mutationOptions(told))
  const isFiltered = filter.search !== '' || filter.first !== '' || filter.last !== '' || group !== null

  return (
    <>
      <search className="flex flex-wrap items-end gap-3">
        <SearchField label="Search students" value={list.search} onChange={(search) => setList({ search })} />
        <GroupSelect groups={groups} group={group} />
        <details className="max-w-full py-2">
          <summary className="cursor-pointer rounded-sm text-accent-content">{filter.first + filter.last === '' ? 'Filter by first letter' : 'Filter by first letter: on'}</summary>
          <div className="mt-2 space-y-2">
            <InitialsBar label="First name" value={filter.first} onChange={(first) => setList({ first })} />
            <InitialsBar label="Last name" value={filter.last} onChange={(last) => setList({ last })} />
          </div>
        </details>
      </search>
      <Load query={table}>
        {(data) => (
          <>
            {!data.hasItems ? (
              <EmptyState icon="chart-bar" title="Nothing to grade yet">
                Assignments and quizzes appear here when you add them to the course. Add a grade item for work done elsewhere, such as a paper exam.
              </EmptyState>
            ) : (
              data.students.length === 0 && (
                <EmptyState icon="users" title={isFiltered ? 'Nobody matches' : 'No students yet'}>
                  {isFiltered ? 'Change the search or the filter to see more people.' : 'Marks appear here once students join the course.'}
                </EmptyState>
              )
            )}
            {data.hasItems && (
              <>
                <div className="space-y-1 text-sm text-muted">
                  <p>
                    {editing
                      ? 'Marks save as you leave a cell. Enter or the down arrow moves down, Shift+Enter or the up arrow moves up, and Escape undoes what you typed.'
                      : 'Turn Edit mode on in the top bar to type marks here.'}
                  </p>
                  <p>Totals here use every item, released or not. Students only see items you have released.</p>
                </div>
                {data.folded.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm text-muted">Collapsed columns:</span>
                    {data.folded.map(({ key, title }) => (
                      <Button key={key} size="sm" icon="plus" aria-label={`Show the column ${title}`} onClick={() => collapse.mutate({ courseId, column: key, on: false })}>
                        {title}
                      </Button>
                    ))}
                  </div>
                )}
                <p role="status" className={cx('text-sm font-medium text-ink', editing && 'min-h-5')}>
                  {status}
                </p>
                <Table
                  label={`Marks for ${course?.title ?? ''}`}
                  rows
                  onKeyDown={moveInColumn}
                  head={
                    <>
                      <Headings courseId={courseId} headings={data.headings} canEdit={editing && canManage} />
                      <tr>
                        <NameHeader list={filter} onChange={setList} />
                        {data.columns.map((column) =>
                          column.kind === 'total' ? (
                            <TotalHeader key={column.key} column={column} onHide={() => collapse.mutate({ courseId, column: column.key, on: true })} />
                          ) : (
                            <ItemHeader
                              key={column.key}
                              courseId={courseId}
                              group={group}
                              item={column}
                              canManage={canManage}
                              list={filter}
                              onSort={setList}
                              onHide={() => collapse.mutate({ courseId, column: column.key, on: true })}
                              onEdit={() => setEdited(column.id)}
                            />
                          ),
                        )}
                      </tr>
                    </>
                  }
                >
                  {data.students.map((student) => (
                    <StudentRow key={student.id} courseId={courseId} student={student} columns={data.columns} editing={editing} onOpen={setOpen} onSaved={setStatus} />
                  ))}
                  {data.students.length > 0 && <Averages columns={data.columns} />}
                </Table>
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <Select
                    label="Students on a page"
                    className="w-40"
                    options={pageSizes.map((size) => ({ value: size, label: String(size) }))}
                    value={filter.perPage}
                    onChange={(perPage: number) => setList({ perPage })}
                  />
                  <div className="grow">
                    <Pagination page={data.page} perPage={filter.perPage} total={data.total} />
                  </div>
                </div>
              </>
            )}
            <Modal title={data.columns.find((column) => column.kind === 'item' && column.id === open?.itemId)?.title ?? ''} open={open !== null} onOpenChange={() => setOpen(null)}>
              {open && <MarkDetails courseId={courseId} cell={open} close={() => setOpen(null)} />}
            </Modal>
            {edited !== null && <ItemDialog courseId={courseId} itemId={edited} open onOpenChange={() => setEdited(null)} />}
          </>
        )}
      </Load>
    </>
  )
}

/** The categories above their columns, one line for each level. */
function Headings({ courseId, headings, canEdit }: { courseId: number; headings: Data['headings']; canEdit: boolean }) {
  return headings.map((line, level) => (
    <tr key={level}>
      {level === 0 && <td rowSpan={headings.length} className={cx(stays, 'bg-surface')} />}
      {line.map(({ category, span }, place) =>
        category ? (
          <th key={`${category.id}-${place}`} scope="colgroup" colSpan={span} className="border-s border-line">
            <span className="flex items-center gap-2">
              {category.name}
              {canEdit && !category.isEmpty && (
                <Menu trigger={<Button size="sm" variant="ghost" icon="ellipsis-vertical" aria-label={`Actions for ${category.name}`} />}>
                  <Release
                    courseId={courseId}
                    rowKey={`category-${category.id}`}
                    isReleased={!category.isHidden}
                    question={`Release every mark in ${category.name}? Students with a mark are told.`}
                  />
                  <Lock courseId={courseId} rowKey={`category-${category.id}`} isLocked={category.isLocked} />
                </Menu>
              )}
            </span>
          </th>
        ) : (
          <td key={place} colSpan={span} className="border-s border-line" />
        ),
      )}
    </tr>
  ))
}

type Sorting = { list: Pick<List, 'sort' | 'dir'>; onSort: (change: Partial<List>) => void }

const sortOf = ({ sort, dir }: Sorting['list']) => ({
  isBy: (column: string) => sort === column,
  /** The other way round when it is pressed again. */
  by: (column: string) => ({ sort: column, dir: sort === column && dir === 'asc' ? 'desc' : 'asc' }),
  aria: dir === 'desc' ? ('descending' as const) : ('ascending' as const),
  arrow: <Icon name={dir === 'desc' ? 'chevron-down' : 'chevron-up'} size={16} className="inline" />,
})

function NameHeader({ list, onChange }: { list: Sorting['list']; onChange: Change }) {
  const sort = sortOf(list)
  return (
    <th scope="col" className={cx(stays, 'align-top!')} aria-sort={sort.isBy('name') || sort.isBy('last') ? sort.aria : undefined}>
      <span className="flex gap-x-1.5 max-sm:flex-col">
        {Object.entries({ name: 'First name', last: 'Last name' }).map(([column, label]) => (
          <button
            key={column}
            type="button"
            aria-label={`Sort by ${label}`}
            onClick={() => onChange(sort.by(column))}
            className="inline-flex items-center gap-1 rounded-sm text-accent-content not-first:before:text-muted not-first:before:content-['/'] max-sm:before:hidden"
          >
            {label}
            {sort.isBy(column) && sort.arrow}
          </button>
        ))}
      </span>
    </th>
  )
}

function TotalHeader({ column, onHide }: { column: Total; onHide: () => void }) {
  return (
    <th scope="col" className="min-w-32 border-s border-line align-top! whitespace-normal!">
      <div className="flex items-start justify-between gap-2">
        {column.title}
        <Menu trigger={<Button size="sm" variant="ghost" icon="ellipsis-vertical" aria-label={`Actions for ${column.title}`} />}>
          <MenuItem icon="minus" onSelect={onHide}>
            Hide this total
          </MenuItem>
        </Menu>
      </div>
    </th>
  )
}

function ItemHeader({
  courseId,
  group,
  item,
  canManage,
  list,
  onSort,
  onHide,
  onEdit,
}: Sorting & { courseId: number; group: number | null; item: Item; canManage: boolean; onHide: () => void; onEdit: () => void }) {
  const sort = sortOf(list)
  const key = String(item.id)
  const zeros = useMutation(
    trpc.gradebook.fillZeros.mutationOptions({
      ...told,
      onSuccess: (count) => toast(count === 0 ? 'Everyone already has a mark.' : `${count === 1 ? '1 student was' : `${count} students were`} given ${least}.`, 'success'),
    }),
  )
  // Lower than the minimum is no mark.
  const least = Math.max(0, item.min_points)
  return (
    <th scope="col" className="min-w-44 border-s border-line align-top! whitespace-normal!" aria-sort={sort.isBy(key) ? sort.aria : undefined}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          {item.activityId === null ? item.title : <TextLink to={`/activities/${item.activityId}`}>{item.title}</TextLink>}
          {sort.isBy(key) && <> {sort.arrow}</>}
          <span className="mt-1 block text-xs font-normal text-muted">
            {item.type === 'value' || item.type === 'scale' ? `${rangeWords(item)}${item.isLeftOut ? ', not counted' : ''}` : 'Feedback only'}
          </span>
          <span className="flex flex-wrap gap-1 pt-1 empty:hidden">
            {!item.isReleased && <Badge tone="warning">Not released</Badge>}
            {item.isLocked && <Badge>Locked</Badge>}
          </span>
        </div>
        <Menu trigger={<Button size="sm" variant="ghost" icon="ellipsis-vertical" aria-label={`Actions for ${item.title}`} />}>
          <MenuItem icon="arrows-up-down" onSelect={() => onSort(sort.by(key))}>
            Sort by this grade
          </MenuItem>
          <MenuItem icon="minus" onSelect={onHide}>
            Collapse
          </MenuItem>
          <MenuItem icon="table-cells" to={`/courses/${courseId}/grades/single?item=${item.id}`}>
            Single view for this item
          </MenuItem>
          {canManage && <ItemActions courseId={courseId} item={item} onEdit={onEdit} />}
          {item.type === 'value' && !item.isLocked && (
            <MenuItem
              icon="minus-circle"
              confirm={`Give ${least} to every student without a mark for ${item.title}? This includes students whose work is still waiting to be marked. Nobody is told, and a later mark replaces the ${least}.`}
              onSelect={() => zeros.mutate({ courseId, itemId: item.id, group })}
            >
              {`Give ${least} to everyone without a mark`}
            </MenuItem>
          )}
          {canManage && item.activityId === null && <DeleteItem courseId={courseId} item={item} />}
        </Menu>
      </div>
    </th>
  )
}

/** Drawn again only when something of this student changed: a table can hold thousands of cells. */
const StudentRow = memo(function StudentRow({
  courseId,
  student,
  columns,
  editing,
  onOpen,
  onSaved,
}: {
  courseId: number
  student: Student
  columns: Column[]
  editing: boolean
  onOpen: (cell: CellId) => void
  onSaved: (status: string) => void
}) {
  return (
    <tr>
      <th scope="row" className={cx(stays, 'max-w-32 min-w-28 align-top! wrap-anywhere sm:max-w-64 sm:min-w-40')}>
        <span className="flex items-center gap-2">
          <Avatar name={student.name} picture={student.picture} size={28} className="max-sm:hidden" />
          <TextLink to={`/courses/${courseId}/grades/user?student=${student.id}`} className="min-w-0">
            {student.name}
          </TextLink>
        </span>
        <span className="block text-xs text-muted">{student.email}</span>
      </th>
      {columns.map((column) =>
        column.kind === 'item' ? (
          <MarkCell key={column.key} courseId={courseId} item={column} student={student} editing={editing} onOpen={onOpen} onSaved={onSaved} />
        ) : (
          <td key={column.key} className="border-s border-line align-top! whitespace-nowrap tabular-nums">
            <span className={column.id === 0 ? 'font-bold' : 'font-medium'}>{student.totals[column.id]}</span>
            {column.id === 0 && (
              <span className="block text-xs text-muted">
                {student.percent}, {student.markedShare} marked
              </span>
            )}
          </td>
        ),
      )}
    </tr>
  )
})

function Averages({ columns }: { columns: Column[] }) {
  return (
    <tr className="font-bold">
      <th scope="row" className={cx(stays, 'font-bold!')}>
        Overall average
      </th>
      {columns.map(({ key, average }) => (
        <td key={key} className="border-s border-line tabular-nums">
          {average && (
            <>
              {average.text}
              <span className="sr-only"> from</span> <span className="text-xs font-normal text-muted">({average.marks})</span>
              {key === 'total-0' && <span className="block text-xs font-normal text-muted">{average.percent}</span>}
            </>
          )}
        </td>
      ))}
    </tr>
  )
}
