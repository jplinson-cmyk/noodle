import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { type ResponsePart, responseParts } from '../../../shared/quizzes.ts'
import { trpc } from '../../app/api.ts'
import { Load, Pagination, Table } from '../../ui/index.ts'
import { columns, downloadOf, Filters, type Frame, NoAttempts, PersonCells, PersonHead, ReportPage, useAttempts } from './report-parts.tsx'

export default function ResponsesPage() {
  return <ReportPage report="/responses">{(page) => <Responses {...page} />}</ReportPage>
}

const extra = { text: 'Question text', response: 'Response', right: 'Right answer' }

function Responses({ activityId, frame, group }: { activityId: number; frame: Frame; group: number | null }) {
  const { list, change, filter, size, page } = useAttempts(group)
  const [shown, setShown] = useState([...Object.keys(columns), 'response'])
  const parts = (Object.keys(responseParts) as ResponsePart[]).filter((part) => shown.includes(part))
  const query = useQuery(trpc.quizzes.responses.queryOptions({ activityId, ...filter, size, page, parts }, { placeholderData: keepPreviousData }))
  const heads = frame.questions.flatMap(({ slot, number, name }) => parts.map((part) => ({ key: `${slot} ${part}`, label: `${responseParts[part]} ${number}`, name })))

  return (
    <>
      <Filters
        {...{ list, change, filter, frame, extra, shown }}
        onShown={setShown}
        total={query.data?.total}
        download={downloadOf(activityId, 'responses', filter, { parts: parts.join() })}
      />
      <Load query={query}>
        {({ rows, total, page }) =>
          rows.length === 0 ? (
            <NoAttempts filter={filter} />
          ) : (
            <>
              <Table
                label="Responses"
                head={
                  <>
                    <PersonHead {...{ list, change, shown, frame }} />
                    {heads.map(({ key, label, name }) => (
                      <th key={key} scope="col" title={name}>
                        {label}
                      </th>
                    ))}
                  </>
                }
              >
                {rows.map((row) => (
                  <tr key={`${row.person.id} ${row.attempt?.id}`}>
                    <PersonCells row={row} shown={shown} decimals={frame.decimals.grade} />
                    {heads.map(({ key }, index) => (
                      <td key={key} className="min-w-40 wrap-anywhere">
                        {row.cells[index] || '\u2013'}
                      </td>
                    ))}
                  </tr>
                ))}
              </Table>
              <Pagination page={page} perPage={size} total={total} />
            </>
          )
        }
      </Load>
    </>
  )
}
