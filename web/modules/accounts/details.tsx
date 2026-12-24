import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { type Answers, detailsForm, type ProfileField } from '../../../shared/accounts.ts'
import { queryClient, trpc } from '../../app/api.ts'
import { startQuery, useArrivalPage, usePerson } from '../../app/start.ts'
import { Card, Form, Load, PageHeader, Submit, useForm } from '../../ui/index.ts'
import { ExtraFields } from './parts.tsx'

export default function Details() {
  return (
    <div className="max-w-xl">
      <PageHeader title="More about you">Extra details this site asks for.</PageHeader>
      <Load whole query={useQuery(trpc.accounts.details.queryOptions())}>
        {({ fields, custom }) => <Card>{fields.length ? <DetailsForm fields={fields} custom={custom} /> : <p className="text-muted">This site asks for nothing else.</p>}</Card>}
      </Load>
    </div>
  )
}

function DetailsForm({ fields, custom }: { fields: ProfileField[]; custom: Answers }) {
  const { next } = usePerson()
  const navigate = useNavigate()
  const arrival = useArrivalPage()
  const form = useForm(detailsForm, trpc.accounts.saveDetails.mutationOptions(), {
    values: { custom },
    saved: 'Saved.',
    async done() {
      if (next !== '/account/details') return
      // The site was closed to them until now, and the next page asks whether it still is.
      await queryClient.refetchQueries({ queryKey: startQuery.queryKey })
      navigate(arrival)
    },
  })
  return (
    <Form form={form}>
      <ExtraFields form={form} fields={fields} locks />
      {fields.some((field) => field.locked) && <p className="text-sm text-muted">Fields you cannot change are filled in by the staff of this site.</p>}
      {fields.some((field) => !field.locked) && (
        <div>
          <Submit />
        </div>
      )}
    </Form>
  )
}
