import { roleAbilities } from '../../../shared/directory.ts'
import { Problem } from '../../app/problem.tsx'
import { usePerson } from '../../app/start.ts'
import { Heading, Icon, PageHeader, Table } from '../../ui/index.ts'
import { crumbs } from './parts.tsx'

const about = [
  ['Administrator', 'Whole site', 'Controls everything: settings, accounts and all courses.'],
  ['Manager', 'Whole site', 'Creates and runs every course, adds members and manages cohorts and categories.'],
  ['Teacher', 'One course', 'Builds the course, enrols students and gives marks.'],
  ['Assistant', 'One course', 'Marks work and answers questions, but cannot change the course.'],
  ['Student', 'One course', 'Takes part, hands in work and sees their own released marks.'],
  ['Member', 'Whole site', 'Anyone with an account. Gets a role in each course they join.'],
] as const

/** In the order of roleAbilities. */
const roles = ['Administrator', 'Manager', 'Teacher', 'Assistant', 'Student']
/** The roles are fixed, so this page explains them. The rules themselves are in server/rights. */
export default function Roles() {
  const { managesSite } = usePerson()
  if (!managesSite) return <Problem failure={{ status: 403, message: 'You are not allowed to do this.', fields: {} }} />
  return (
    <>
      <PageHeader title="Roles and what they can do" breadcrumbs={crumbs('Users', { label: 'Roles and what they can do' })} />
      <div className="mb-8">
        <Table
          label="Roles"
          head={
            <>
              <th scope="col">Role</th>
              <th scope="col" className="max-sm:hidden">
                Given in
              </th>
              <th scope="col">Description</th>
            </>
          }
        >
          {about.map(([name, where, text]) => (
            <tr key={name}>
              <th scope="row">
                {name}
                <span className="block text-sm font-normal text-muted sm:hidden">{where}</span>
              </th>
              <td className="whitespace-nowrap max-sm:hidden">{where}</td>
              <td>{text}</td>
            </tr>
          ))}
        </Table>
      </div>
      <Heading className="mb-3 text-lg">What each role can do</Heading>
      <Table
        label="What each role can do"
        head={
          <>
            <th scope="col">Task</th>
            {roles.map((role) => (
              <th key={role} scope="col">
                {role}
              </th>
            ))}
          </>
        }
      >
        {Object.entries(roleAbilities).map(([task, row]) => (
          <tr key={task}>
            <th scope="row" className="min-w-40">
              {task}
            </th>
            {roles.map((role, i) => (
              <td key={role}>
                {row[i] ? <Icon name="check" size={20} className="text-success" /> : <span aria-hidden="true">–</span>}
                <span className="sr-only">{row[i] ? 'Yes' : 'No'}</span>
              </td>
            ))}
          </tr>
        ))}
      </Table>
    </>
  )
}
