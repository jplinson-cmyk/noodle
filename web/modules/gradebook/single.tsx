import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { useId, useRef, useState } from 'react'
import { bulkForm, type Cells } from '../../../shared/gradebook.ts'
import { type Answer, queryClient, trpc } from '../../app/api.ts'
import { failure, told } from '../../app/failure.ts'
import {
  Alert,
  Button,
  EmptyState,
  ErrorText,
  Form,
  Heading,
  Input,
  LinkButton,
  Load,
  Loading,
  Select,
  StickyFooter,
  Submit,
  Table,
  toast,
  useForm,
  useList,
} from '../../ui/index.ts'
import { caughtUp, GroupSelect, StaffPage, type StaffProps, wordOptions } from './parts.tsx'

type Data = Answer['gradebook']['single']
type Line = NonNullable<Data['lines']>[number]
type Side = { courseId: number; group: number | null; item: number | null; student: number | null }

export default () => <StaffPage heading="Single view" page={SingleView} />

/** All grades of one item, or all grades of one student, in one form. */
function SingleView({ courseId, groups, group }: StaffProps) {
  const [list, setList] = useList({ item: 0, student: 0 })
  const side: Side = { courseId, group, item: list.item || null, student: list.item ? null : list.student || null }
  const single = useQuery(trpc.gradebook.single.queryOptions(side, { placeholderData: keepPreviousData }))
  return (
    <Load query={single}>
      {({ items, students, item, lines }) => (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <GroupSelect groups={groups} group={group} />
            <Select
              label="Grade item"
              className="w-full sm:w-72"
              empty="Choose a grade item"
              options={items.map(({ id, title }) => ({ value: id, label: title }))}
              value={side.item}
              onChange={(item: number | null) => setList({ item: item ?? 0, student: 0 })}
            />
            <span className="py-2 text-muted">or</span>
            <Select
              label="Student"
              className="w-full sm:w-72"
              empty="Choose a student"
              options={students.map(({ id, name }) => ({ value: id, label: name }))}
              value={side.student}
              onChange={(student: number | null) => setList({ student: student ?? 0, item: 0 })}
            />
          </div>
          {single.isPlaceholderData ? (
            // The grades of what was chosen before must not be taken for these.
            <Loading />
          ) : lines === null || lines.length === 0 ? (
            <EmptyState icon="table-cells" title={lines ? 'Nothing to show' : 'Choose a grade item or a student'}>
              You can then change all their grades in one form.
            </EmptyState>
          ) : (
            <Lines
              key={`${side.group} ${side.item} ${side.student}`}
              side={side}
              item={item}
              name={(side.item ? items.find((one) => one.id === side.item)?.title : students.find((one) => one.id === side.student)?.name) ?? ''}
              lines={lines}
            />
          )}
        </>
      )}
    </Load>
  )
}

/** What somebody made of a line, and what it was when they began. */
type Edits = Record<string, { shown: Cells; typed: Cells }>

function Lines({ side, item, name, lines }: { side: Side; item: Data['item']; name: string; lines: Line[] }) {
  const [edits, setEdits] = useState<Edits>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const id = useId()
  const form = useRef<HTMLFormElement>(null)

  const change = (line: Line, typed: Partial<Cells>) => {
    setEdits((now) => {
      const edit = now[line.id] ?? { shown: line.cells, typed: line.cells }
      return { ...now, [line.id]: { shown: edit.shown, typed: { ...edit.typed, ...typed } } }
    })
    setErrors(({ [`${line.id}.points`]: _, ...others }) => others)
  }
  const keep = (stays: (id: string, edit: Edits[string]) => boolean) => setEdits((now) => Object.fromEntries(Object.entries(now).filter(([id, edit]) => stays(id, edit))))

  const save = useMutation(
    trpc.gradebook.saveSingle.mutationOptions({
      onSuccess: async (count, { rows }) => {
        setErrors({})
        setProblem(null)
        toast(count === 0 ? 'Saved. No grade changed.' : count === 1 ? 'Saved. 1 grade changed.' : `Saved. ${count} grades changed.`, 'success')
        await caughtUp(trpc.gradebook.single.queryFilter())
        // Unless somebody typed on while it was sent.
        const sent = new Map(rows.map((row) => [String(row.id), row.typed]))
        keep((id, edit) => sent.get(id) !== edit.typed)
      },
      onError: async (error) => {
        const { fields, message } = failure(error)
        setErrors(fields)
        setProblem(Object.keys(fields).length > 0 ? null : message)
        setTimeout(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
        // Who saves once more after "somebody else changed this" has been told the grade as it is now.
        await queryClient.invalidateQueries(trpc.gradebook.single.queryFilter())
        const fresh = queryClient.getQueryData(trpc.gradebook.single.queryKey(side))?.lines ?? []
        setEdits((now) => {
          const next = { ...now }
          for (const { id, cells, isOpen } of fresh) {
            const edit = next[id]
            // Locked by now: the line cannot be put right, and would hold back the others.
            if (!isOpen) delete next[id]
            else if (edit && fields[`${id}.points`]) next[id] = { shown: cells, typed: edit.typed }
          }
          return next
        })
      },
    }),
  )
  const clear = useMutation(
    trpc.gradebook.useActivityMark.mutationOptions({
      ...told,
      onSuccess: (_, { itemId, studentId }) => {
        toast('Override cleared.', 'success')
        keep((id) => id !== String(side.item === null ? itemId : studentId))
      },
    }),
  )

  return (
    <>
      <form
        id={id}
        ref={form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          if (!save.isPending) save.mutate({ ...side, rows: Object.entries(edits).map(([id, edit]) => ({ id: Number(id), ...edit })) })
        }}
      >
        <Table
          label={`Grades for ${name}`}
          head={
            <>
              <th scope="col">{side.item ? 'Student' : 'Grade item'}</th>
              <th scope="col">Range</th>
              <th scope="col">Grade</th>
              <th scope="col">Feedback</th>
              <th scope="col">Overridden</th>
              <th scope="col">Exclude</th>
              <th scope="col">Hidden</th>
              <th scope="col">Locked</th>
            </>
          }
        >
          {lines.map((line) => (
            <LineRow
              key={line.id}
              line={line}
              typed={edits[line.id]?.typed ?? line.cells}
              error={errors[`${line.id}.points`]}
              onChange={(typed) => change(line, typed)}
              onClear={() => clear.mutate({ courseId: side.courseId, itemId: line.itemId, studentId: line.studentId })}
            />
          ))}
        </Table>
      </form>
      {(item === null || item.type === 'value' || item.type === 'scale') && <Bulk side={side} item={item} isDirty={Object.keys(edits).length > 0} />}
      {problem && (
        <Alert tone="danger" role="alert">
          {problem}
        </Alert>
      )}
      <StickyFooter>
        <Button type="submit" form={id} variant="primary" busy={save.isPending}>
          Save changes
        </Button>
      </StickyFooter>
    </>
  )
}

const ticks = { excluded: 'Exclude', hidden: 'Hidden', locked: 'Locked' } as const

function LineRow({ line, typed, error, onChange, onClear }: { line: Line; typed: Cells; error?: string; onChange: (typed: Partial<Cells>) => void; onClear: () => void }) {
  const id = useId()
  const takesPoints = line.type === 'value' || line.type === 'scale'
  const canType = line.isOpen && !line.cells.locked
  const points = {
    'aria-label': `Grade: ${line.name}`,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': error ? id : undefined,
    value: typed.points,
  }
  return (
    <tr className="align-top">
      <th scope="row" className="min-w-40">
        {line.name}
        {!canType && <span className="block text-xs text-muted">{line.isMe ? 'You cannot mark yourself' : 'Locked'}</span>}
      </th>
      <td className="whitespace-nowrap tabular-nums">{line.type === 'scale' ? line.scale : takesPoints ? `${line.min_points}–${line.max_points}` : '–'}</td>
      <td>
        {!takesPoints ? (
          '–'
        ) : !canType ? (
          <span className="tabular-nums">{line.text}</span>
        ) : line.type === 'scale' ? (
          <select {...points} className="control h-9 w-36 ps-2 text-sm" onChange={(event) => onChange({ points: event.target.value })}>
            <option value="">–</option>
            {wordOptions(line.words).map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        ) : (
          <input
            {...points}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            maxLength={100}
            className="control h-9 w-24 px-2.5 tabular-nums"
            onChange={(event) => onChange({ points: event.target.value })}
          />
        )}
        <ErrorText id={id} className="mt-1 max-w-52">
          {error}
        </ErrorText>
      </td>
      <td className="min-w-56">
        <textarea
          rows={1}
          maxLength={20_000}
          aria-label={`Feedback: ${line.name}`}
          disabled={!canType}
          value={typed.feedback}
          onChange={(event) => onChange({ feedback: event.target.value })}
          className="control min-h-9 px-2.5 py-1.5 text-sm"
        />
      </td>
      <td className="whitespace-nowrap">
        {line.isOverridden ? 'Yes ' : 'No'}
        {line.canClear && canType && (
          <LinkButton className="text-sm" onClick={onClear}>
            Clear<span className="sr-only">: {line.name}</span>
          </LinkButton>
        )}
      </td>
      {Object.entries(ticks).map(([tick, label]) => (
        <td key={tick}>
          <input
            type="checkbox"
            className="choice"
            aria-label={`${label}: ${line.name}`}
            disabled={!line.isOpen}
            checked={typed[tick as keyof typeof ticks]}
            onChange={(event) => onChange({ [tick]: event.target.checked })}
          />
        </td>
      ))}
    </tr>
  )
}

/** One value in many cells at once. */
function Bulk({ side, item, isDirty }: { side: Side; item: Data['item']; isDirty: boolean }) {
  const form = useForm(bulkForm, trpc.gradebook.fill.mutationOptions(), {
    values: { bulk: 'empty', bulk_points: '' },
    input: (values) => ({ ...side, ...values }),
    done: (count) => toast(count === 0 ? 'Nothing to fill.' : count === 1 ? '1 grade filled.' : `${count} grades filled.`, 'success'),
  })
  return (
    <Form form={form} className="space-y-3">
      <Heading level={3}>Bulk insert</Heading>
      <div className="flex flex-wrap items-start gap-3">
        <Select label="Fill" className="w-44" options={{ empty: 'Empty grades', all: 'All grades' }} {...form.field('bulk')} />
        {item?.type === 'scale' ? (
          <Select label="With" className="w-44" options={[{ value: '', label: 'Choose' }, ...wordOptions(item.words)]} {...form.field('bulk_points')} />
        ) : (
          <Input label="With" className="w-44" inputMode="decimal" autoComplete="off" maxLength={100} {...form.field('bulk_points')} />
        )}
        <Submit variant="default" className="mt-7" disabled={isDirty} confirm="Fill these grades now? Everyone in the list is included.">
          Insert
        </Submit>
      </div>
      {/* Otherwise saving would put the old value back over what was filled in. */}
      {isDirty && <p className="text-sm text-muted">Save your changes first.</p>}
    </Form>
  )
}
