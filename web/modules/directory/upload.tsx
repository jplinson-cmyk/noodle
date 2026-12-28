import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { counted, type RowAction, type RowCounts, separators, siteRoles, type UploadRow, uploadForm, uploadModes } from '../../../shared/directory.ts'
import { type Answer, api, queryClient, trpc } from '../../app/api.ts'
import { failure } from '../../app/failure.ts'
import { Alert, Badge, Button, Card, Checkbox, FileField, Form, Heading, Load, PageHeader, Progress, Select, Submit, Table, toast, useForm } from '../../ui/index.ts'
import { crumbs, saveCsv } from './parts.tsx'

type Checked = Answer['directory']['upload']['check']
type Lists = Answer['directory']['upload']['form']
type Upload = { going: boolean; stopped: boolean; done: number; counts: RowCounts; problems: UploadRow[]; csv: string }

const actions = { add: ['Add', 'success'], update: ['Update', 'info'], skip: ['Leave out', 'neutral'], error: ['Problem', 'danger'] } as const
const Action = ({ action }: { action: RowAction }) => <Badge tone={actions[action][1]}>{actions[action][0]}</Badge>

export default function UploadPage() {
  const lists = useQuery(trpc.directory.upload.form.queryOptions())
  return (
    <Load query={lists} whole>
      {(lists) => (
        <>
          <PageHeader title="Upload users" breadcrumbs={crumbs('Users', { label: 'Upload users' })}>
            Add or update many people from a CSV file. New people can get an email with a link to choose their own password.
          </PageHeader>
          <Steps {...lists} />
        </>
      )}
    </Load>
  )
}

/** Choose a file, see what would happen, and then let it happen. */
function Steps(lists: Lists) {
  const [checked, setChecked] = useState<Checked | null>(null)
  const [upload, setUpload] = useState<Upload | null>(null)
  const form = useForm(uploadForm, trpc.directory.upload.check.mutationOptions(), {
    values: { file: null, separator: ',', mode: 'add', role: 'member', cohort_id: null, invite: true },
    done: setChecked,
  })

  /** A few rows for each question, so a long file never runs into the time limit of the server. */
  const start = async (first: string) => {
    let now: Upload = { going: true, stopped: false, done: 0, counts: { add: 0, update: 0, skip: 0, error: 0 }, problems: [], csv: '' }
    setUpload(now)
    try {
      for (let ticket: string | null = first; ticket !== null; ) {
        // Nobody touches the page meanwhile, and that must not log them out halfway. web/app/api.ts listens for this.
        dispatchEvent(new Event('wheel'))
        const answer: Answer['directory']['upload']['next'] = await api.directory.upload.next.mutate({ ticket })
        ticket = answer.ticket
        const { stopped, done, counts } = answer
        now = { going: ticket !== null, stopped, done, counts, problems: [...now.problems, ...answer.problems].slice(0, 100), csv: now.csv + answer.csv }
        setUpload(now)
      }
    } catch (error) {
      toast(failure(error).message, 'danger')
      setUpload({ ...now, going: false, stopped: true })
    }
    queryClient.invalidateQueries()
  }

  if (checked && upload) {
    return (
      <Running
        upload={upload}
        total={checked.total}
        invited={form.values.invite}
        again={() => {
          setChecked(null)
          setUpload(null)
          form.reset()
        }}
      />
    )
  }
  if (checked) return <Preview checked={checked} start={() => start(checked.ticket)} back={() => setChecked(null)} />

  const { roles, cohorts, fields, mayUpdate } = lists
  return (
    <Form form={form}>
      <Card className="flex flex-col gap-6">
        <FileField label="CSV file" accept=".csv,.txt" required {...form.field('file')} />
        <details>
          <summary className="cursor-pointer text-accent-content">What the file must look like</summary>
          <div className="mt-2 flex flex-col gap-2 text-muted">
            <p>The first row names the columns. Each next row is one person.</p>
            <p>
              Needed: <code>email</code>, <code>name</code> (or <code>firstname</code>, <code>lastname</code>)
            </p>
            <p className="wrap-anywhere">
              Optional: <code>role</code> (admin, manager, member), <code>timezone</code> (Europe/London), <code>cohort</code> (its name or ID), <code>suspended</code> (0, 1)
              {fields.map((field) => (
                <span key={field}>
                  , <code>profile_field_{field}</code>
                </span>
              ))}
            </p>
            <pre className="overflow-x-auto rounded-md bg-sunk p-3 text-sm text-ink">
              {'email,name,timezone\nann@example.com,Ann Example,Europe/London\nbo@example.com,Bo Example,'}
            </pre>
          </div>
        </details>
        <Select label="Separator between columns" className="max-w-xs" options={separators} {...form.field('separator')} />
        <Select label="What to do" className="max-w-md" options={mayUpdate ? uploadModes : { add: uploadModes.add }} {...form.field('mode')} />
        {roles.length > 1 && (
          <Select
            label="Site role when the file gives none"
            className="max-w-xs"
            options={roles.map((role) => ({ value: role, label: siteRoles[role] }))}
            {...form.field('role')}
          />
        )}
        {cohorts.length > 0 && (
          <Select
            label="Add everyone to a cohort"
            className="max-w-xs"
            empty="No"
            options={cohorts.map(({ id, name }) => ({ value: id, label: name }))}
            {...form.field('cohort_id')}
          />
        )}
        <Checkbox label="Send new people an invitation" description="Without one they cannot log in yet. You can send it later from the list of users." {...form.field('invite')} />
      </Card>
      <div>
        <Submit>Check the file</Submit>
      </div>
    </Form>
  )
}

function Preview({ checked: { counts, rows, problems, csv }, start, back }: { checked: Checked; start: () => void; back: () => void }) {
  const change = counts.add + counts.update
  return (
    <>
      <Counts counts={counts} />
      <Heading className="mb-3 text-lg">First rows of the file</Heading>
      <Table
        label="First rows of the file"
        head={
          <>
            <th scope="col">Line</th>
            <th scope="col">Email address</th>
            <th scope="col" className="max-sm:hidden">
              Name
            </th>
            <th scope="col">What happens</th>
          </>
        }
      >
        {rows.map((row) => (
          <tr key={row.line}>
            <td>{row.line}</td>
            <td className="wrap-anywhere">
              {row.email}
              <span className="block text-sm text-muted sm:hidden">{row.name}</span>
            </td>
            <td className="max-sm:hidden">{row.name}</td>
            <td>
              <Action action={row.action} /> {row.problems.join(' ')}
            </td>
          </tr>
        ))}
      </Table>
      <div className="mt-6 flex flex-wrap gap-2">
        {change > 0 && (
          <Button variant="primary" onClick={start}>
            Upload {counted(change, 'user', 'users')}
          </Button>
        )}
        <Button onClick={back}>Back</Button>
      </div>
      <Refused rows={problems} counts={counts} csv={csv} />
    </>
  )
}

function Running({ upload: { going, stopped, done, counts, problems, csv }, total, invited, again }: { upload: Upload; total: number; invited: boolean; again: () => void }) {
  // Closing the window now leaves the rest of the file undone.
  useEffect(() => {
    if (!going) return
    const ask = (event: BeforeUnloadEvent) => event.preventDefault()
    addEventListener('beforeunload', ask)
    return () => removeEventListener('beforeunload', ask)
  }, [going])

  return (
    <>
      <Counts counts={counts} />
      {going ? (
        <div className="flex flex-col gap-2">
          <Progress value={(100 * done) / total} label={`${done} of ${total} rows done`} />
          <p className="text-muted">Keep this page open until it is finished.</p>
        </div>
      ) : (
        <>
          {stopped ? (
            <Alert tone="danger" role="alert" className="mb-6">
              The upload stopped after {done} of {total} rows because something went wrong. The numbers above are what was done. You can upload the same file again: people who were
              added are left out.
            </Alert>
          ) : (
            <Alert tone="success" className="mb-6">
              {invited ? 'The file is done. New people have been sent an invitation.' : 'The file is done. No invitations were sent.'}
            </Alert>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" to="/admin/users">
              Browse list of users
            </Button>
            <Button onClick={again}>Upload another file</Button>
          </div>
        </>
      )}
      <Refused rows={problems} counts={counts} csv={csv} />
    </>
  )
}

const Counts = ({ counts }: { counts: RowCounts }) => (
  <dl className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Result">
    {(Object.keys(actions) as RowAction[]).map((action) => (
      <div key={action} className="rounded-md border border-line bg-surface p-4">
        <dt>
          <Action action={action} />
        </dt>
        <dd className="mt-2 text-2xl font-bold">{counts[action]}</dd>
      </div>
    ))}
  </dl>
)

function Refused({ rows, counts, csv }: { rows: UploadRow[]; counts: RowCounts; csv: string }) {
  if (rows.length === 0) return null
  return (
    <>
      <div className="mt-8 mb-3 flex flex-wrap items-center justify-between gap-2">
        <Heading className="text-lg">Rows that change nothing</Heading>
        {/* Excel reads the file as UTF-8 only with this mark at the start. */}
        <Button size="sm" icon="arrow-down-tray" onClick={() => saveCsv('upload-problems.csv', `\ufeffline,email,problem\n${csv}`)}>
          Download as CSV
        </Button>
      </div>
      <Table
        label="Rows that change nothing"
        head={
          <>
            <th scope="col">Line</th>
            <th scope="col">Email address</th>
            <th scope="col">Reason</th>
          </>
        }
      >
        {rows.map((row) => (
          <tr key={row.line}>
            <td>{row.line}</td>
            <td className="wrap-anywhere">{row.email}</td>
            <td>{row.problems.join(' ')}</td>
          </tr>
        ))}
      </Table>
      {counts.skip + counts.error > rows.length && <p className="mt-2 text-muted">Only the first {rows.length} are shown. The download has all of them.</p>}
    </>
  )
}
