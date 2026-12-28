import type { Answer } from '../../app/api.ts'
import { ActivityIcon, Markdown, Table, TextLink, Time } from '../../ui/index.ts'
import { indent } from './parts.tsx'

type Row = Answer['gradebook']['mine']['rows'][number]

const Passed = ({ pass }: { pass: { isPassed: boolean; mark: string } | null }) =>
  pass && <span className="block text-xs font-normal text-muted">{pass.isPassed ? 'Passed' : `Below the pass mark of ${pass.mark}`}</span>

const number = 'whitespace-nowrap tabular-nums'

/** The grades of one person, the same for the person and for staff. */
export function ReportTable({ rows, label = 'Grades' }: { rows: Row[]; label?: string }) {
  return (
    <Table
      label={label}
      head={
        <>
          <th scope="col">Grade item</th>
          <th scope="col" className="whitespace-normal!">
            Calculated weight
          </th>
          <th scope="col" className="min-w-28">
            Grade
          </th>
          <th scope="col">Range</th>
          <th scope="col">Percentage</th>
          <th scope="col">Feedback</th>
          <th scope="col" className="whitespace-normal!">
            Contribution to course total
          </th>
        </>
      }
    >
      {rows.map((row) =>
        row.kind === 'category' ? (
          <tr key={`category-${row.id}`}>
            <th scope="rowgroup" colSpan={7} style={indent(row.depth, 0.75)} className="font-bold!">
              {row.title}
            </th>
          </tr>
        ) : row.kind === 'total' ? (
          <tr key={`total-${row.id}`} className="font-bold">
            <th scope="row" style={indent(row.depth, 0.75)} className="font-bold!">
              {row.title}
            </th>
            <td />
            <td className="tabular-nums">
              {row.grade}
              <Passed pass={row.pass} />
            </td>
            <td className={number}>{row.range}</td>
            <td className={number}>{row.percent}</td>
            <td />
            <td />
          </tr>
        ) : (
          <Item key={`item-${row.id}`} row={row} />
        ),
      )}
    </Table>
  )
}

function Item({ row }: { row: Extract<Row, { kind: 'item' }> }) {
  const { activity } = row
  return (
    <tr className="align-top">
      <th scope="row" style={indent(row.depth, 0.75)} className="min-w-48">
        <span className="flex items-center gap-2">
          {activity && <ActivityIcon icon={activity.icon} category={activity.category} size={28} />}
          <span className="min-w-0">
            {activity?.isOpen ? <TextLink to={`/activities/${activity.id}`}>{row.title}</TextLink> : row.title}
            {row.isHidden && <span className="text-sm text-muted"> (hidden)</span>}
            {activity?.due_at && (
              <span className="block text-xs text-muted">
                Due: <Time value={activity.due_at} />
              </span>
            )}
          </span>
        </span>
      </th>
      <td className={number}>{row.weight}</td>
      <td className="tabular-nums">
        {row.grade ?? <span className="text-muted">Not marked yet</span>}
        <Passed pass={row.pass} />
        {row.grade !== null && row.isExcluded && <span className="block text-xs text-muted">Excluded from the total</span>}
      </td>
      <td className={number}>{row.range}</td>
      <td className={number}>{row.percent}</td>
      <td className="min-w-40">
        {row.feedback ? (
          <Markdown text={row.feedback} />
        ) : (
          <>
            <span aria-hidden="true">–</span>
            <span className="sr-only">None</span>
          </>
        )}
      </td>
      <td className={number}>{row.contribution}</td>
    </tr>
  )
}
