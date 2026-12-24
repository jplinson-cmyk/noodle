import type { ReactNode } from 'react'
import { WORKFLOW } from '../../../shared/assignments.ts'
import { takesPoints } from '../../../shared/grades.ts'
import { Avatar, Button, Checkbox, cx, ErrorText, Menu, MenuItem, SortHeader, Table, TextLink, Time } from '../../ui/index.ts'
import { Status } from './parts.tsx'
import { type List, type Row, type Scope, useChange } from './submissions.tsx'

/** What stands in the cells of one row. print: how the row was when it was read, so that nobody writes over somebody else. */
export type Typed = { points: string; feedback: string; print: string }
type Quick = { typed: Record<string, Typed>; errors: Record<string, string>; type: (row: Row, cells: Partial<Typed>) => void }

type Props = {
  scope: Scope
  list: List
  pictures: boolean
  sort: { sort: string; dir: string }
  onSort: (change: { sort: string; dir: string }) => void
  ticked: string[]
  onTick: (keys: string[]) => void
  onExtend: (row: Row) => void
  /** Null: the marks are only shown. */
  quick: Quick | null
}

export function SubmissionTable({ scope, list, pictures, sort, onSort, ticked, onTick, onExtend, quick }: Props) {
  const takesWork = list.takesText || list.takesFiles
  const withGroups = list.rows.some((row) => row.group !== null)
  const others = list.rows.filter((row) => !row.isMe).map((row) => row.key)
  const sorted = (column: string, text: string, className?: string) => (
    <SortHeader column={column} list={sort} onChange={onSort} className={className}>
      {text}
    </SortHeader>
  )
  const head = (
    <>
      <th scope="col" className="w-10">
        <Checkbox
          hideLabel
          label="Select everyone on this page"
          value={ticked.length > 0 && ticked.length === others.length}
          partly={ticked.length > 0 && ticked.length < others.length}
          onChange={(on: boolean) => onTick(on ? others : [])}
        />
      </th>
      {sorted('name', list.hidesNames ? 'Participant' : 'Student', 'sticky start-0 z-10')}
      {withGroups && <th scope="col">Group</th>}
      {sorted('status', 'Status')}
      {sorted('grade', 'Grade')}
      <th scope="col">
        <span className="sr-only">Actions</span>
      </th>
      {takesWork && sorted('received', 'Received')}
      {takesWork && sorted('modified', 'Last modified (submission)')}
      {list.takesText && <th scope="col">Online text</th>}
      {list.takesFiles && <th scope="col">Files</th>}
      {takesWork && <th scope="col">Comments</th>}
      {list.hasWorkflow && <th scope="col">Marking state</th>}
      {list.hasAllocation && <th scope="col">Marker</th>}
      <th scope="col">Last modified (grade)</th>
      {list.givesFiles && <th scope="col">Feedback files</th>}
      {list.givesComments && <th scope="col">Feedback comments</th>}
      {takesPoints(list.item) && <th scope="col">Final grade</th>}
    </>
  )

  return (
    <Table label="Submissions" head={head}>
      {list.rows.map((row) => {
        const typing = quick !== null && !row.isFrozen
        return (
          <tr key={row.key}>
            <td>
              <Checkbox
                hideLabel
                label={`Select ${row.name}`}
                disabled={row.isMe}
                value={ticked.includes(row.key)}
                onChange={(on: boolean) => onTick(on ? [...ticked, row.key] : ticked.filter((key) => key !== row.key))}
              />
            </td>
            <th scope="row" className="sticky start-0 z-10">
              {/* On a phone the column that stays put leaves room for the others. */}
              <span className="flex max-w-32 items-center gap-3 sm:max-w-none">
                {pictures && <Avatar name={row.name} picture={row.picture} className="max-sm:hidden" />}
                <span className="min-w-24 wrap-anywhere">{row.name}</span>
              </span>
            </th>
            {withGroups && <td>{row.group ?? none}</td>}
            <td>
              <span className="flex flex-wrap gap-1">
                <Status of={row} takesWork={takesWork} />
              </span>
              {row.extendedUntil && (
                <span className="mt-1 block text-sm text-muted">
                  Extension until <Time value={row.extendedUntil} />
                </span>
              )}
            </td>
            <td className="whitespace-nowrap tabular-nums">{typing ? <GradeCell list={list} row={row} quick={quick} /> : pointsOf(list, row)}</td>
            <td>{!row.isMe && <RowActions scope={scope} list={list} row={row} onExtend={onExtend} />}</td>
            {takesWork && (
              <>
                <td className="min-w-32">
                  <Time value={row.receivedAt} />
                </td>
                <td className="min-w-32">
                  <Time value={row.modifiedAt} />
                </td>
              </>
            )}
            {list.takesText && <td className="max-w-64 min-w-44">{row.text || none}</td>}
            {list.takesFiles && <FilesCell files={row.files} />}
            {takesWork && <td className="tabular-nums">{row.comments}</td>}
            {list.hasWorkflow && <td className="whitespace-nowrap">{WORKFLOW[row.state]}</td>}
            {list.hasAllocation && <td>{row.marker ?? none}</td>}
            <td className="min-w-32">
              <Time value={row.gradedAt} />
            </td>
            {list.givesFiles && <FilesCell files={row.feedbackFiles} />}
            {list.givesComments && (
              <td className="min-w-56">
                {typing ? (
                  <textarea
                    rows={2}
                    aria-label={`Feedback for ${row.name}`}
                    value={quick.typed[row.key]?.feedback ?? row.feedback}
                    onChange={(event) => quick.type(row, { feedback: event.target.value })}
                    className="control px-2 py-1"
                  />
                ) : (
                  row.feedbackText || none
                )}
              </td>
            )}
            {takesPoints(list.item) && <td className="whitespace-nowrap tabular-nums">{row.finalGrade}</td>}
          </tr>
        )
      })}
    </Table>
  )
}

const none = '–'

function pointsOf({ item }: List, { points }: Row): ReactNode {
  if (points === null) return none
  return item.type === 'scale' ? (item.words?.[points - 1] ?? none) : `${points} / ${item.maxPoints}`
}

const FilesCell = ({ files }: { files: Row['files'] }) => (
  <td className="max-w-64">
    {files.length === 0
      ? none
      : files.map(({ id, name, url }) => (
          <TextLink key={id} href={url} newTab className="block truncate">
            {name}
          </TextLink>
        ))}
  </td>
)

/** Text, not a number, so the server can say what is wrong with "8,5" or "ten". */
function GradeCell({ list: { item }, row, quick }: { list: List; row: Row; quick: Quick }) {
  const error = quick.errors[row.key]
  const id = `mark-error-${row.key}`
  const field = {
    'aria-label': `Grade for ${row.name}`,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': error ? id : undefined,
    value: quick.typed[row.key]?.points ?? (row.points === null ? '' : String(row.points)),
    onChange: (event: { target: { value: string } }) => quick.type(row, { points: event.target.value }),
  }
  return (
    <>
      {item.type === 'scale' ? (
        <select {...field} className="control h-8 min-w-32 ps-2.5 text-sm">
          <option value="">No grade</option>
          {item.words?.map((word, index) => (
            <option key={index} value={index + 1}>
              {word}
            </option>
          ))}
        </select>
      ) : item.type === 'value' ? (
        <span className="flex items-center gap-1">
          <input type="text" inputMode="decimal" {...field} className={cx('control h-8 w-20! px-2 text-sm')} />/ {item.maxPoints}
        </span>
      ) : (
        none
      )}
      <div role="alert">
        <ErrorText id={id} className="mt-1 min-w-44 whitespace-normal">
          {error}
        </ErrorText>
      </div>
    </>
  )
}

function RowActions({ scope, list, row, onExtend }: { scope: Scope; list: List; row: Row; onExtend: (row: Row) => void }) {
  const change = useChange()
  const act = (what: 'lock' | 'unlock' | 'draft') => change.mutate({ ...scope, keys: [row.key], action: { do: what } })
  return (
    <div className="flex items-center justify-end gap-1">
      <Button size="sm" to={row.submissionId ? `/submissions/${row.submissionId}` : `/activities/${scope.activityId}/grader/${row.key}`} aria-label={`Grade ${row.name}`}>
        Grade
      </Button>
      <Menu trigger={<Button size="sm" variant="ghost" icon="ellipsis-vertical" busy={change.isPending} aria-label={`More actions for ${row.name}`} />}>
        {!list.hidesNames && row.hasDeadline && <MenuItem onSelect={() => onExtend(row)}>Grant extension</MenuItem>}
        {row.isLocked ? (
          <MenuItem onSelect={() => act('unlock')}>Allow changes to the submission</MenuItem>
        ) : (
          <MenuItem onSelect={() => act('lock')}>Prevent changes to the submission</MenuItem>
        )}
        {row.canRevert && (
          <MenuItem confirm="Turn this submission back into a draft? You cannot open it until the student submits again." onSelect={() => act('draft')}>
            Revert to draft
          </MenuItem>
        )}
      </Menu>
    </div>
  )
}
