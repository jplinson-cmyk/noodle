import { useMutation } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { trpc } from '../../app/api.ts'
import { failure } from '../../app/failure.ts'
import { cx, ErrorText, Icon } from '../../ui/index.ts'
import { caughtUp, wordOptions } from './parts.tsx'
import type { Column, Student } from './table.tsx'

type Item = Extract<Column, { kind: 'item' }>
export type CellId = { itemId: number; studentId: number }

export type CellProps = {
  courseId: number
  item: Item
  student: Student
  editing: boolean
  /** Opens the dialog about this mark. */
  onOpen: (cell: CellId) => void
  /** What to read out after saving. */
  onSaved: (status: string) => void
}

/** One mark in the table: to read, and in Edit mode to type. */
export function MarkCell({ courseId, item, student, editing, onOpen, onSaved }: CellProps) {
  const mark = student.marks[item.id]
  const isLocked = item.isLocked || mark?.isLocked === true
  const takesPoints = item.type === 'value' || item.type === 'scale'
  const notes = [mark?.isOverridden && 'Overridden', mark?.isHidden && 'Hidden', mark && isLocked && 'Locked', mark?.isExcluded && 'Excluded'].filter(Boolean)
  return (
    <td className={cx('border-s border-line align-top!', mark?.isOverridden && 'bg-warning-soft')}>
      {editing && takesPoints && !isLocked && !student.isMe ? (
        <MarkField courseId={courseId} item={item} student={student} onSaved={onSaved} />
      ) : (
        <span className={cx('tabular-nums', (mark?.isHidden || !item.isReleased) && 'text-muted italic', mark?.isExcluded && 'line-through')}>{mark?.text ?? '–'}</span>
      )}
      {notes.length > 0 && <span className="block text-xs text-muted">{notes.join(', ')}</span>}
      {student.isMe ? (
        <span className="block text-xs text-muted">You cannot mark yourself</span>
      ) : editing ? (
        <button
          type="button"
          onClick={() => onOpen({ itemId: item.id, studentId: student.id })}
          className="mt-1 rounded-sm py-0.5 text-start text-xs text-accent-content hover:underline"
        >
          {mark?.points == null ? 'Details' : mark.by === null ? 'Automatic' : `By ${mark.by}`}
          <span className="sr-only">
            {' '}
            Open details: {item.title}, {student.name}
          </span>
        </button>
      ) : (
        mark?.hasFeedback && (
          <>
            {' '}
            <Icon name="chat-bubble-left-ellipsis" size={16} className="inline text-muted" />
            <span className="sr-only">Has feedback</span>
          </>
        )
      )}
    </td>
  )
}

function MarkField({ courseId, item, student, onSaved }: Pick<CellProps, 'courseId' | 'item' | 'student' | 'onSaved'>) {
  const id = useId()
  const shown = String(student.marks[item.id]?.points ?? '')
  /** Null: nobody is typing, so the cell follows the server. */
  const [typed, setTyped] = useState<string | null>(null)
  const save = useMutation(
    trpc.gradebook.mark.mutationOptions({
      // Two changes of one cell arrive in the order in which they were made.
      scope: { id: `mark-${item.id}-${student.id}` },
      onSuccess: async (status, { value }) => {
        onSaved(status)
        // What was typed stays until the table has it.
        await caughtUp(trpc.gradebook.table.queryFilter())
        setTyped((now) => (now === value ? null : now))
      },
      onError: () => onSaved(''),
    }),
  )
  const wrong = save.isError ? failure(save.error) : null
  const error = wrong && (wrong.fields.points ?? wrong.message)
  const send = (value: string) => {
    if (value !== shown) save.mutate({ courseId, itemId: item.id, studentId: student.id, value })
    else if (!save.isPending) {
      setTyped(null)
      save.reset()
    }
  }
  const same = {
    'data-mark': item.id,
    'aria-label': `${item.title}, ${student.name}`,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': error ? id : undefined,
    value: typed ?? shown,
  }
  return (
    <>
      {item.type === 'scale' ? (
        <select
          {...same}
          className="control h-9 w-36 ps-2 text-sm"
          onChange={(event) => {
            setTyped(event.target.value)
            send(event.target.value)
          }}
        >
          <option value="">–</option>
          {wordOptions(item.words).map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      ) : (
        <input
          {...same}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          maxLength={100}
          className="control h-9 w-24 px-2.5 tabular-nums"
          onFocus={(event) => event.target.select()}
          onChange={(event) => setTyped(event.target.value)}
          onBlur={() => typed !== null && send(typed)}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || typed === null) return
            setTyped(null)
            save.reset()
          }}
        />
      )}
      <ErrorText id={id} className="mt-1 max-w-44 text-xs">
        {error}
      </ErrorText>
    </>
  )
}

/** Enter and the arrows go up and down a column of marks. Leaving a cell saves it. */
export function moveInColumn(event: React.KeyboardEvent<HTMLTableElement>) {
  const input = event.target as HTMLElement
  if (!input.matches('input[data-mark]')) return
  const step = { Enter: event.shiftKey ? -1 : 1, ArrowDown: 1, ArrowUp: -1 }[event.key]
  if (!step) return
  event.preventDefault()
  const column = [...event.currentTarget.querySelectorAll<HTMLElement>(`[data-mark="${input.dataset.mark}"]`)]
  const next = column[column.indexOf(input) + step] ?? input
  input.blur()
  next.focus()
}
