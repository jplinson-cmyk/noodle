import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { type BackupSource, fileForm, type RestoreState, restoreForm } from '../../../shared/backups.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Alert, Button, Card, Checkbox, FileField, Form, Input, Load, PageHeader, Select, Submit, Table, Time, useForm } from '../../ui/index.ts'
import { adminCrumbs } from '../site/crumbs.ts'
import type { Backup } from './rows.tsx'

type Holds = Answer['backups']['read']

export default function Restore() {
  const [params, setParams] = useSearchParams()
  const backupId = /^\d{1,9}$/.test(params.get('backup') ?? '') ? Number(params.get('backup')) : 0
  /** A file from the computer that was sent and read. */
  const [file, setFile] = useState<{ upload: string; read: Holds } | null>(null)
  const query = useQuery(trpc.backups.restoring.queryOptions(undefined, { refetchInterval: (query) => (query.state.data?.last?.status === 'queued' ? 3000 : false) }))
  const chosen = useQuery(trpc.backups.read.queryOptions({ backupId }, { enabled: backupId > 0 && !file, retry: false }))
  const forget = useMutation(trpc.backups.forgetFile.mutationOptions())
  const leave = () => {
    setFile(null)
    setParams({}, { replace: true })
    // What happens now stands above.
    scrollTo(0, 0)
  }

  return (
    <Load query={query} whole>
      {({ last, maxMb, backups }) => (
        <>
          <PageHeader title="Restore a course" breadcrumbs={[...adminCrumbs('Courses', '').slice(0, 2), { label: 'Backups', to: '/admin/backups' }, { label: 'Restore a course' }]}>
            A restore always makes a new, hidden course. Nothing on this site changes. To bring parts of it into a course you have, use Import in that course afterwards.
          </PageHeader>
          {last && !file && !backupId && <LastRestore state={last} />}
          {file ? (
            <NewCourse
              source={{ upload: file.upload }}
              read={file.read}
              done={leave}
              cancel={() => {
                forget.mutate({ upload: file.upload })
                leave()
              }}
            />
          ) : backupId > 0 ? (
            <>
              <Load query={chosen}>{(read) => <NewCourse key={backupId} source={{ backupId }} read={read} done={leave} cancel={leave} />}</Load>
              {chosen.isError && (
                <Button className="mt-4" onClick={leave}>
                  Choose another backup
                </Button>
              )}
            </>
          ) : (
            <Choose maxMb={maxMb} backups={backups} onFile={setFile} />
          )}
        </>
      )}
    </Load>
  )
}

const people = (count: number) =>
  count === 1 ? '1 person has no account here and was left out, with their work.' : `${count} people have no account here and were left out, with their work.`
const files = (count: number) =>
  count === 1 ? '1 file was left out. It is too large or not an allowed type.' : `${count} files were left out. They are too large or not an allowed type.`

function LastRestore({ state }: { state: RestoreState }) {
  if (state.status === 'queued') return <Alert className="mb-6 max-w-3xl">Restoring {state.title}. You can leave this page; it goes on without you.</Alert>
  if (state.status === 'failed') {
    return (
      <Alert tone="danger" role="alert" className="mb-6 max-w-3xl">
        {state.title} was not restored. {state.error}
      </Alert>
    )
  }
  const { missing_people, missing_files, check, checks } = state.notes
  return (
    <Alert tone="success" className="mb-6 max-w-3xl">
      <p>{state.title} is restored. It is hidden from students until you show it.</p>
      <p>Set passwords, join keys and external tools again: they are never in a backup.</p>
      {missing_people > 0 && <p>{people(missing_people)}</p>}
      {missing_files > 0 && <p>{files(missing_files)}</p>}
      {checks > 0 && (
        <p>
          Hidden until you check their settings: {check.join(', ')}
          {checks > check.length && ` and ${checks - check.length} more`}
        </p>
      )}
      <Button size="sm" className="mt-3" to={`/courses/${state.course_id}`}>
        Go to the new course
      </Button>
    </Alert>
  )
}

function Choose({ maxMb, backups, onFile }: { maxMb: number; backups: Backup[]; onFile: (file: { upload: string; read: Holds }) => void }) {
  const form = useForm(fileForm, trpc.backups.readFile.mutationOptions(), {
    values: { file: null },
    done: (read, { file }) => file && onFile({ upload: file, read }),
  })
  return (
    <>
      <Card className="mb-6 max-w-3xl">
        <h2 className="mb-4 text-xl/6 font-bold">Use a file from your computer</h2>
        <Form form={form} className="space-y-4">
          <FileField
            label="Backup file"
            description={`A zip file made by Noodle, up to ${maxMb} MB. A larger one has to be made on this site.`}
            accept=".zip"
            maxMb={maxMb}
            {...form.field('file')}
          />
          <Submit>Continue</Submit>
        </Form>
      </Card>
      {backups.length > 0 && (
        <>
          <h2 className="mb-3 text-xl/6 font-bold">Or use a backup on this site</h2>
          <Table
            label="Backups on this site"
            head={
              <>
                <th scope="col">Course</th>
                <th scope="col" className="max-sm:hidden">
                  Date
                </th>
                <th scope="col" className="max-sm:hidden">
                  Contents
                </th>
                <th scope="col">Actions</th>
              </>
            }
          >
            {backups.map(({ id, title, created_at, contents }) => (
              <tr key={id}>
                <th scope="row" className="font-normal wrap-anywhere">
                  {title}
                  <span className="block text-sm text-muted sm:hidden">
                    <Time value={created_at} />. {contents}.
                  </span>
                </th>
                <td className="whitespace-nowrap max-sm:hidden">
                  <Time value={created_at} />
                </td>
                <td className="max-sm:hidden">{contents}</td>
                <td className="w-px">
                  <Button size="sm" to={`/admin/restore?backup=${id}`} aria-label={`Choose the backup of ${title}`}>
                    Choose
                  </Button>
                </td>
              </tr>
            ))}
          </Table>
        </>
      )}
    </>
  )
}

const counted = (count: number, one: string, more: string) => `${count} ${count === 1 ? one : more}`

function NewCourse({ source, read: { holds, categories, values }, done, cancel }: { source: BackupSource; read: Holds; done: () => void; cancel: () => void }) {
  const form = useForm(restoreForm, trpc.backups.restore.mutationOptions(), { values, input: (values) => ({ source, ...values }), done })
  return (
    <Card className="max-w-3xl">
      <h2 className="mb-2 text-xl/6 font-bold wrap-anywhere">{holds.title}</h2>
      <p className="mb-6 text-muted">
        Made <Time value={holds.created_at} />. {counted(holds.sections, 'section', 'sections')}, {counted(holds.activities, 'activity', 'activities')}.{' '}
        {holds.people ? 'With people and their work.' : 'Without people.'} {holds.people && !holds.grades && 'Without grades.'} {!holds.files && 'Without files.'}
      </p>
      <Form form={form} className="space-y-6">
        <Input label="Course full name" required maxLength={200} {...form.field('title')} />
        <Input label="Course short name" required maxLength={50} {...form.field('code')} />
        <Select label="Course category" required empty="Choose a category" options={categories} {...form.field('category_id')} />
        {holds.people && (
          <Checkbox label="Include people and their work" description="People are found by email address. Whoever has no account here is left out." {...form.field('people')} />
        )}
        <div className="flex gap-3">
          <Submit>Restore</Submit>
          <Button onClick={cancel}>Cancel</Button>
        </div>
      </Form>
    </Card>
  )
}
