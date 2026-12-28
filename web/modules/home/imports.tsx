import { useMutation, useQuery } from '@tanstack/react-query'
import { type ImportForm, importForm, syncLabels } from '../../../shared/home.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { failure } from '../../app/failure.ts'
import { Button, FileField, Form, Heading, Input, Load, PageHeader, RadioGroup, Select, Submit, Table, Time, toast, useForm } from '../../ui/index.ts'

type Imported = Answer['home']['importedCalendars']

const kinds = { user: 'User', course: 'Course', site: 'Site' }
const empty: ImportForm = { name: '', from: 'url', source: '', file: null, interval: '1440', type: 'user', course_id: null }

export default function ImportedCalendars() {
  const imported = useQuery(trpc.home.importedCalendars.queryOptions())
  return (
    <>
      <PageHeader
        title="Imported calendars"
        breadcrumbs={[{ label: 'Calendar', to: '/calendar' }, { label: 'Imported calendars' }]}
        actions={<Button to="/calendar/export">Export calendar</Button>}
      />
      <Load query={imported}>
        {({ calendars, courses, managesSite }) => (
          <>
            {calendars.length === 0 ? <p className="text-muted">No imported calendars yet.</p> : <Calendars calendars={calendars} />}
            <Heading className="mt-8 mb-4">Import a calendar</Heading>
            <NewImport courses={courses} managesSite={managesSite} />
          </>
        )}
      </Load>
    </>
  )
}

function Calendars({ calendars }: Pick<Imported, 'calendars'>) {
  const says = (text: string) => ({ onSuccess: () => toast(text, 'success'), onError: (error: unknown) => toast(failure(error).message, 'danger') })
  const update = useMutation(trpc.home.updateCalendar.mutationOptions(says('Calendar updated.')))
  const remove = useMutation(trpc.home.removeCalendar.mutationOptions(says('Calendar removed, with its events.')))
  return (
    <Table
      label="Imported calendars"
      head={
        <>
          <th scope="col">Calendar</th>
          <th scope="col">Kind of event</th>
          <th scope="col">Events</th>
          <th scope="col">Last updated</th>
          <th scope="col">Updates</th>
          <th scope="col">
            <span className="sr-only">Actions</span>
          </th>
        </>
      }
    >
      {calendars.map(({ id, name, type, course, events, last_synced_at, interval_minutes, hasAddress }) => (
        <tr key={id}>
          <th scope="row" className="text-start font-normal wrap-anywhere">
            {name}
          </th>
          <td>{course ?? kinds[type as keyof typeof kinds]}</td>
          <td className="tabular-nums">{events}</td>
          <td>{last_synced_at ? <Time value={last_synced_at} /> : 'Never'}</td>
          <td>{syncLabels[interval_minutes as keyof typeof syncLabels]}</td>
          <td>
            <div className="flex gap-2">
              {hasAddress && (
                <Button size="sm" aria-label={`Update now: ${name}`} busy={update.isPending && update.variables.id === id} onClick={() => update.mutate({ id })}>
                  Update now
                </Button>
              )}
              <Button
                size="sm"
                aria-label={`Remove: ${name}`}
                busy={remove.isPending && remove.variables.id === id}
                confirm="Remove this calendar and all its events?"
                onClick={() => remove.mutate({ id })}
              >
                Remove
              </Button>
            </div>
          </td>
        </tr>
      ))}
    </Table>
  )
}

function NewImport({ courses, managesSite }: Omit<Imported, 'calendars'>) {
  const form = useForm(importForm, trpc.home.importCalendar.mutationOptions(), { values: empty, saved: 'Calendar imported.', done: (): void => form.reset() })
  const types: Record<string, string> = { user: kinds.user, ...(courses.length > 0 && { course: kinds.course }), ...(managesSite && { site: kinds.site }) }
  return (
    <Form form={form} className="flex max-w-3xl flex-col gap-5">
      <Input label="Calendar name" maxLength={200} required {...form.field('name')} />
      <RadioGroup label="Import from" options={{ url: 'Calendar URL', file: 'Calendar file (.ics)' }} {...form.field('from')} />
      {form.values.from === 'url' ? (
        <>
          <Input label="Calendar URL" type="url" placeholder="https://" maxLength={2048} required {...form.field('source')} />
          <Select label="Update how often" options={Object.entries(syncLabels).map(([value, label]) => ({ value, label }))} {...form.field('interval')} />
        </>
      ) : (
        <FileField
          label="Calendar file (.ics)"
          accept=".ics,.ical,text/calendar"
          description="Up to 2 MB."
          required
          {...form.field('file')}
          error={form.errors.file ?? form.errors.source}
        />
      )}
      <Select label="Kind of event" options={types} {...form.field('type')} />
      {form.values.type === 'course' && (
        <Select label="Course" required empty="Choose a course" options={courses.map(({ id, title }) => ({ value: id, label: title }))} {...form.field('course_id')} />
      )}
      <div>
        <Submit>Import calendar</Submit>
      </div>
    </Form>
  )
}
