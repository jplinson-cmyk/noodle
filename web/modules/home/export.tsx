import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { type ExportForm, exportEvents, exportForm, exportPeriods, exportQuery } from '../../../shared/home.ts'
import { trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Alert, Button, Form, Input, PageHeader, RadioGroup, Submit, toast, useForm } from '../../ui/index.ts'

const start: ExportForm = { events: 'all', period: 'recent', back: 30, ahead: 60 }

/** Takes the calendar out as a file, or as an address that other calendar programs can follow. */
export default function ExportCalendar() {
  const [path, setPath] = useState<string | null>(null)
  const form = useForm(exportForm, trpc.home.calendarAddress.mutationOptions(), {
    values: start,
    input: () => ({ renew: false }),
    done: (result) => setPath(result.path),
  })
  const options = exportForm.safeParse(form.values)

  return (
    <>
      <PageHeader
        title="Export calendar"
        breadcrumbs={[{ label: 'Calendar', to: '/calendar' }, { label: 'Export calendar' }]}
        actions={<Button to="/calendar/imported">Imported calendars</Button>}
      />
      <Form form={form} className="flex max-w-3xl flex-col gap-6">
        <RadioGroup label="Events to export" options={exportEvents} {...form.field('events')} />
        <RadioGroup label="Time period" options={exportPeriods} {...form.field('period')} />
        {form.values.period === 'custom' && (
          <div className="grid max-w-md grid-cols-2 gap-4">
            <Input label="Days back" type="number" min={0} max={365} {...form.field('back')} />
            <Input label="Days ahead" type="number" min={0} max={365} {...form.field('ahead')} />
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Submit variant="default">Get calendar URL</Submit>
          {options.success ? (
            <Button variant="primary" href={`/calendar/export/download?${exportQuery(options.data)}`} download>
              Export
            </Button>
          ) : (
            // Sent, the form says what is wrong with the days.
            <Submit>Export</Submit>
          )}
        </div>
      </Form>
      {path && options.success && <Address path={path} query={exportQuery(options.data)} renewed={setPath} />}
    </>
  )
}

function Address({ path, query, renewed }: { path: string; query: string; renewed: (path: string) => void }) {
  const renew = useMutation(trpc.home.calendarAddress.mutationOptions({ ...told, onSuccess: (result) => renewed(result.path) }))
  const address = `${location.origin}${path}?${query}`
  const copy = () =>
    navigator.clipboard.writeText(address).then(
      () => toast('Copied.', 'success'),
      () => toast('Select the address and copy it yourself.', 'danger'),
    )
  return (
    <div className="mt-6 flex max-w-3xl flex-col gap-3" role="status">
      <div className="flex items-end gap-2">
        <Input label="Calendar URL" readOnly value={address} className="min-w-0 flex-1" onFocus={(event) => event.target.select()} />
        {/* A browser copies only for a site with https. */}
        {window.isSecureContext && <Button onClick={copy}>Copy</Button>}
      </div>
      <Alert tone="warning">Anyone with this address can read your calendar. Paste it only into your own calendar app.</Alert>
      <div>
        <Button busy={renew.isPending} confirm="The old address stops working everywhere you used it. Continue?" onClick={() => renew.mutate({ renew: true })}>
          Replace this address
        </Button>
      </div>
    </div>
  )
}
