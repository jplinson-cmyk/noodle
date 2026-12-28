import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { Avatar, Card, EmptyState, Pagination, Segments, Table, TextLink, Time, useList } from '../../ui/index.ts'
import { closedText, Export } from './parts.tsx'

/** Everything people sent, one row for each, and who did not answer yet. */
export default function Responses() {
  const activityId = useNumber('activity')
  const [list, setList] = useList({ waiting: 0, page: 1 })
  const Shown = list.waiting ? Waiting : Sent
  return <Shown activityId={activityId} page={Math.max(1, list.page)} show={(waiting) => setList({ waiting })} />
}

type Props = { activityId: number; page: number; show: (waiting: 0 | 1) => void }

/** Only when names are recorded. */
const Which = ({ waiting, show }: { waiting: '0' | '1'; show: Props['show'] }) => (
  <Segments label="Show" value={waiting} options={{ 0: 'Responses', 1: 'Not answered yet' }} onChange={(chosen) => show(chosen === '1' ? 1 : 0)} />
)

function Sent({ activityId, page, show }: Props) {
  const sent = useQuery(trpc.feedback.responses.queryOptions({ activityId, page }, { placeholderData: keepPreviousData }))
  return (
    <ActivityPage activityId={activityId} query={sent} heading="Responses">
      {({ anonymous, closed, perPage, total, heads, rows }) => (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-4">
            {!anonymous && <Which waiting="0" show={show} />}
            {total > 0 && <Export activityId={activityId} />}
          </div>
          {total === 0 ? (
            <EmptyState icon="inbox" title={closed ? closedText : 'No answers yet'} />
          ) : (
            rows.length > 0 && (
              <Table
                label="Responses"
                head={
                  <>
                    <th scope="col">Response</th>
                    <th scope="col">Date</th>
                    {heads.map(({ id, title }) => (
                      <th key={id} scope="col" className="min-w-40">
                        {title}
                      </th>
                    ))}
                  </>
                }
              >
                {rows.map(({ number, name, date, texts }) => (
                  <tr key={number}>
                    <th scope="row" className="whitespace-nowrap">
                      <TextLink to={`/activities/${activityId}/feedback/responses/${number}`}>{name}</TextLink>
                    </th>
                    <td className="whitespace-nowrap">{date ? <Time value={date} /> : 'Not shown'}</td>
                    {heads.map(({ id }, i) => (
                      <td key={id} className="wrap-anywhere">
                        {texts[i] ?? '-'}
                      </td>
                    ))}
                  </tr>
                ))}
              </Table>
            )
          )}
          <Pagination page={page} perPage={perPage} total={total} />
        </>
      )}
    </ActivityPage>
  )
}

function Waiting({ activityId, page, show }: Props) {
  const waiting = useQuery(trpc.feedback.waiting.queryOptions({ activityId, page }, { placeholderData: keepPreviousData }))
  return (
    <ActivityPage activityId={activityId} query={waiting} heading="Not answered yet">
      {({ perPage, total, rows }) => (
        <>
          <div className="mb-4">
            <Which waiting="1" show={show} />
          </div>
          {total === 0 ? (
            <EmptyState icon="inbox" title="Everyone has answered" />
          ) : (
            rows.length > 0 && (
              <Card>
                <ul className="space-y-3">
                  {rows.map(({ id, name, picture }) => (
                    <li key={id} className="flex items-center gap-3">
                      <Avatar name={name} picture={picture} />
                      <span className="min-w-0 wrap-anywhere">{name}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            )
          )}
          <Pagination page={page} perPage={perPage} total={total} />
        </>
      )}
    </ActivityPage>
  )
}
