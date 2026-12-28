import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router'
import type { z } from 'zod'
import { people, policyAudiences, policyForm, policyStates, policyTypes } from '../../../shared/directory.ts'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { usePerson } from '../../app/start.ts'
import { Button, Card, Checkbox, Form, Input, Load, MarkdownField, PageHeader, Select, Submit, toast, useForm } from '../../ui/index.ts'
import { crumbs, NotAllowed } from './parts.tsx'

const empty = { title: '', type: 'site', audience: 'signed_in', summary: null, body: '', status: 'draft', optional: false, minor: false } as const

/** A new policy, or one that is there. */
export default function Policy() {
  const isNew = useParams().policy === undefined
  const { isAdmin } = usePerson()
  if (!isAdmin) return <NotAllowed />
  return isNew ? <PolicyForm policyId={null} agreed={0} values={empty} /> : <Existing />
}

function Existing() {
  const policyId = useNumber('policy')
  const policy = useQuery(trpc.directory.policies.get.queryOptions({ policyId }))
  return (
    <Load query={policy} whole>
      {({ agreed, values }) => <PolicyForm key={policyId} policyId={policyId} agreed={agreed} values={{ ...values, minor: false }} />}
    </Load>
  )
}

function PolicyForm({ policyId, agreed, values }: { policyId: number | null; agreed: number; values: z.input<typeof policyForm> }) {
  const navigate = useNavigate()
  const form = useForm(policyForm, trpc.directory.policies.save.mutationOptions(), {
    values,
    input: (form) => ({ policyId, form }),
    done({ askAgain }) {
      toast(askAgain ? 'Saved as a new version. Everyone is asked again.' : 'Policy saved.', 'success')
      navigate('/admin/policies')
    },
  })
  const heading = policyId ? values.title : 'New policy'
  return (
    <>
      <PageHeader title={heading} breadcrumbs={crumbs('Users', { label: 'Policies', to: '/admin/policies' }, { label: heading })} />
      <Card>
        <Form form={form}>
          <Input label="Name" required maxLength={150} {...form.field('title')} />
          <Select label="Type" options={policyTypes} {...form.field('type')} />
          <Select
            label="Who can read it"
            description="Choose everyone to show it on the registration page. People agree to it once they are signed in."
            options={policyAudiences}
            {...form.field('audience')}
          />
          <MarkdownField label="Summary" description="Optional. A few plain lines people see first." rows={4} maxLength={2000} {...form.field('summary')} />
          <MarkdownField label="Full text" required rows={16} {...form.field('body')} />
          <Select
            label="Status"
            description="Only an active policy is shown. A policy that is not optional stops people, you too, until they agree."
            options={policyStates}
            {...form.field('status')}
          />
          <Checkbox label="Agreeing is optional" {...form.field('optional')} />
          {agreed > 0 && (
            <Checkbox
              label="This is a small change"
              description={`${people(agreed)} agreed to this version. Tick this for a spelling fix, or they are asked again.`}
              {...form.field('minor')}
            />
          )}
          <div className="flex gap-2">
            <Submit />
            <Button to="/admin/policies">Cancel</Button>
          </div>
        </Form>
      </Card>
    </>
  )
}
