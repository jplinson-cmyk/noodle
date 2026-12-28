import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Fragment } from 'react'
import { Link } from 'react-router'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { ActivityIcon, EmptyState, Table, Time, useList } from '../../ui/index.ts'
import { people } from '../people/parts.tsx'
import { GroupSelect, OldViews, ReportPage } from './parts.tsx'

type Seen = Answer['reports']['views']['sections'][number]['activities'][number]['seen']
const inWords = (seen: Seen) => (seen ? `${seen.views === 1 ? '1 view' : `${seen.views} views`} by ${people(seen.people)}` : '0')

/** Activity report: how often everything in the course was opened. */
export default function Views() {
  const courseId = useNumber('course')
  const [{ group }, setList] = useList({ group: 0 })
  const query = useQuery(trpc.reports.views.queryOptions({ courseId, group }, { placeholderData: keepPreviousData }))
  return (
    <ReportPage title="Activity report" query={query}>
      {({ sections }, groups) => (
        <>
          <div className="max-w-xs empty:hidden">
            <GroupSelect groups={groups} value={group} onChange={setList} />
          </div>
          {sections.length === 0 ? (
            <EmptyState icon="chart-bar" title="There are no activities in this course yet" />
          ) : (
            <Table
              label="Activity report"
              head={
                <>
                  <th scope="col">Activity</th>
                  <th scope="col">Views</th>
                  <th scope="col">Last access</th>
                </>
              }
            >
              {sections.map((section) => (
                <Fragment key={section.id}>
                  <tr>
                    <th scope="colgroup" colSpan={3} className="bg-sunk">
                      <span className="font-bold">{section.title}</span>
                    </th>
                  </tr>
                  {section.activities.map(({ id, title, icon, category, seen }) => (
                    <tr key={id}>
                      <th scope="row">
                        <Link to={`/activities/${id}`} className="inline-flex items-center gap-2 text-accent-content wrap-anywhere hover:underline">
                          <ActivityIcon icon={icon} category={category} size={24} />
                          {title}
                        </Link>
                      </th>
                      <td>{inWords(seen)}</td>
                      <td>{seen ? <Time value={seen.last} /> : '-'}</td>
                    </tr>
                  ))}
                </Fragment>
              ))}
            </Table>
          )}
          <OldViews />
        </>
      )}
    </ReportPage>
  )
}
