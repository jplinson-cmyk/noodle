import type { ReactNode } from 'react'
import type { Answer } from '../../app/api.ts'
import { cx, Table, Time } from '../../ui/index.ts'

type Row = Answer['reports']['liveLogs']['rows'][number]

const columns: [label: string, cell: (row: Row) => ReactNode, className?: string][] = [
  ['Time', (row) => <Time value={row.at} />, 'md:whitespace-nowrap'],
  ['User full name', (row) => row.who],
  ['Affected user', (row) => row.affected],
  ['Event context', (row) => row.context],
  ['Component', (row) => row.component],
  ['Event name', (row) => row.event],
  ['Description', (row) => row.description, 'md:min-w-40'],
  ['Origin', (row) => row.origin],
  ['IP address', (row) => row.ip, 'md:whitespace-nowrap'],
]

/** Nine columns do not fit on a phone, so there each event is a card with the names of the columns in it. */
export const LogTable = ({ label, rows }: { label: string; rows: Row[] }) => (
  <Table
    label={label}
    rows
    head={
      <tr className="max-md:hidden">
        {columns.map(([name]) => (
          <th key={name} scope="col">
            {name}
          </th>
        ))}
      </tr>
    }
  >
    {rows.map((row) => (
      <tr key={row.id} className="max-md:block max-md:py-2">
        {columns.map(([name, cell, className]) => {
          const inside = cell(row)
          return (
            <td key={name} className={cx('wrap-anywhere max-md:flex max-md:gap-3 max-md:px-4 max-md:py-0.5', (inside === '' || inside === '-') && 'max-md:hidden', className)}>
              <span className="w-28 shrink-0 text-sm/6 text-muted md:hidden">{name}</span>
              <span className="min-w-0">{inside}</span>
            </td>
          )
        })}
      </tr>
    ))}
  </Table>
)
