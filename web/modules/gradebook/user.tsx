import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { trpc } from '../../app/api.ts'
import { Avatar, Button, EmptyState, Heading, Load, Pagination, Select, StickyFooter, Switch, useList } from '../../ui/index.ts'
import { GroupSelect, StaffPage, type StaffProps } from './parts.tsx'
import { ReportTable } from './report.tsx'

export default () => <StaffPage heading="User report" page={UserReport} />

/** The page a student sees, for one student or for everyone. */
function UserReport({ courseId, groups, group }: StaffProps) {
  const [list, setList] = useList({ student: '', as: 0, page: 1 })
  const student = list.student === 'all' ? 'all' : Number(list.student) || null
  const report = useQuery(
    trpc.gradebook.user.queryOptions({ courseId, group, student, asStudent: list.as === 1, page: Math.max(1, list.page) }, { placeholderData: keepPreviousData }),
  )
  const choose = (id: string | number | null) => setList({ student: String(id ?? '') })
  return (
    <Load query={report}>
      {({ everyone, reports, total, page, perPage }) => {
        const place = everyone.findIndex((one) => one.id === student)
        const [previous, next] = place === -1 ? [] : [everyone[place - 1], everyone[place + 1]]
        return (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <GroupSelect groups={groups} group={group} />
              <Select
                label="Student"
                className="w-full sm:w-72"
                empty="Choose a student"
                options={[{ value: 'all', label: 'All students' }, ...everyone.map(({ id, name }) => ({ value: id, label: name }))]}
                value={student}
                onChange={choose}
              />
              <Switch className="py-2" label="View as the student" value={list.as === 1} onChange={(on: boolean) => setList({ as: Number(on) })} />
            </div>
            {student === null ? (
              <EmptyState icon="user" title="Choose a student">
                Pick somebody above to see their grades, or choose all students.
              </EmptyState>
            ) : (
              reports.length === 0 && <EmptyState icon="users" title="No students here" />
            )}
            {reports.map(({ id, name, picture, rows }) => (
              <section key={id} aria-label={name} className="space-y-3">
                <div className="flex items-center gap-3">
                  <Avatar name={name} picture={picture} />
                  <Heading level={3}>{name}</Heading>
                </div>
                <ReportTable rows={rows} label={`Grades of ${name}`} />
              </section>
            ))}
            {student === 'all' && <Pagination page={page} perPage={perPage} total={total} />}
            {(previous || next) && (
              <StickyFooter>
                {previous && (
                  <Button icon="chevron-left" onClick={() => choose(previous.id)}>
                    {previous.name}
                  </Button>
                )}
                {next && (
                  <Button iconEnd="chevron-right" className="ms-auto" onClick={() => choose(next.id)}>
                    {next.name}
                  </Button>
                )}
              </StickyFooter>
            )}
          </>
        )
      }}
    </Load>
  )
}
