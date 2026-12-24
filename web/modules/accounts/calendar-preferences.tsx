import { useQuery } from '@tanstack/react-query'
import { type CalendarPreferences, calendarForm } from '../../../shared/accounts.ts'
import { trpc } from '../../app/api.ts'
import { Button, Checkbox, Form, Input, Load, PageHeader, Select, Submit, useForm } from '../../ui/index.ts'

const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export default function CalendarPreferencesPage() {
  return (
    <>
      <PageHeader title="Calendar preferences" breadcrumbs={[{ label: 'Preferences', to: '/user/preferences' }, { label: 'Calendar preferences' }]} />
      <Load whole query={useQuery(trpc.accounts.calendarPreferences.queryOptions())}>
        {(chosen) => <PreferencesForm chosen={chosen} />}
      </Load>
    </>
  )
}

function PreferencesForm({ chosen }: { chosen: CalendarPreferences }) {
  const form = useForm(calendarForm, trpc.accounts.saveCalendarPreferences.mutationOptions(), { values: chosen, saved: 'Saved.' })
  return (
    <Form form={form} className="form-rows flex max-w-3xl flex-col gap-5">
      <Select label="Time display format" options={{ default: 'Default', 12: '12-hour (am/pm)', 24: '24-hour' }} {...form.field('time_format')} />
      <Select
        label="First day of the week"
        options={[{ value: 'default', label: 'Default' }, ...days.map((label, day) => ({ value: String(day), label }))]}
        {...form.field('first_day')}
      />
      <Input label="Maximum upcoming events" type="number" min={1} max={20} inputClass="max-w-32" {...form.field('max_events')} />
      <Input label="Upcoming events look-ahead (days)" type="number" min={1} max={365} inputClass="max-w-32" {...form.field('lookahead')} />
      <Checkbox label="Remember which kinds of event I hide" {...form.field('remember')} />
      <div className="flex gap-2">
        <Submit>Save changes</Submit>
        <Button to="/user/preferences">Cancel</Button>
      </div>
    </Form>
  )
}
