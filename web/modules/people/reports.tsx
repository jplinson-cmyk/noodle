import { useQuery } from '@tanstack/react-query'
import { trpc } from '../../app/api.ts'
import { Block, Load, PageHeader } from '../../ui/index.ts'
import { Links } from './parts.tsx'

/** Every report that somebody may open: their own, those of courses they teach, and those of the site. */
export default function Reports() {
  const query = useQuery(trpc.people.reports.queryOptions())
  return (
    <Load query={query} whole>
      {({ courses, site }) => (
        <>
          <PageHeader title="Reports" />
          <div className="grid items-start gap-4 md:grid-cols-2 lg:grid-cols-3">
            <Block title="Your reports">
              <Links
                links={[
                  { label: 'Grades overview', url: '/grades' },
                  { label: 'Browser sessions', url: '/user/sessions' },
                ]}
              />
            </Block>
            {courses.length > 0 && (
              <Block title="Course reports">
                <Links links={courses.map(({ id, title }) => ({ label: title, url: `/courses/${id}/reports` }))} />
              </Block>
            )}
            {site.length > 0 && (
              <Block title="Site reports">
                <Links links={site} />
              </Block>
            )}
          </div>
        </>
      )}
    </Load>
  )
}
