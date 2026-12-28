import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { requestStates, requestTypes } from '../../../shared/accounts.ts'
import { newRequestForm } from '../../../shared/directory.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Badge, Button, EmptyState, Form, Input, Load, Modal, PageHeader, Pagination, Select, Table, Textarea, TextLink, Time, toast, useForm, useList } from '../../ui/index.ts'
import { crumbs, FormButtons, KeptInBackups } from './parts.tsx'

type Request = Answer['directory']['requests']['list']['requests'][number]

const tones: Partial<Record<Request['status'], 'warning' | 'success' | 'danger'>> = { pending: 'warning', complete: 'success', failed: 'danger' }

export default function Requests() {
  const [list, setList] = useList({ status: '', page: 1 })
  const status = (list.status || null) as Request['status'] | null
  const page = useQuery(trpc.directory.requests.list.queryOptions({ status, page: list.page || 1 }, { placeholderData: keepPreviousData }))
  return (
    <Load query={page} whole>
      {({ requests, total, perPage }) => (
        <>
          <PageHeader
            title="Data requests"
            breadcrumbs={crumbs('Users', { label: 'Data requests' })}
            actions={
              <Modal
                title="New request"
                trigger={
                  <Button variant="primary" icon="plus">
                    New request
                  </Button>
                }
              >
                {(close) => <NewRequest done={close} />}
              </Modal>
            }
          >
            People who ask for a copy of their data, or to have it erased.
          </PageHeader>
          {requests.some((request) => request.type === 'erase') && (
            <div className="mb-4">
              <KeptInBackups />
            </div>
          )}
          <Select
            className="mb-4 max-w-xs"
            label="Status"
            empty="All"
            options={requestStates}
            value={status !== null && status in requestStates ? status : null}
            onChange={(status) => setList({ status: status ?? '' })}
          />
          {total === 0 ? (
            <EmptyState icon="shield-check" title="No requests" />
          ) : (
            <Table
              label="Data requests"
              head={
                <>
                  <th scope="col">User</th>
                  <th scope="col" className="max-sm:hidden">
                    Type
                  </th>
                  <th scope="col" className="max-sm:hidden">
                    Requested by
                  </th>
                  <th scope="col" className="max-sm:hidden">
                    Date
                  </th>
                  <th scope="col" className="max-sm:hidden">
                    Status
                  </th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </>
              }
            >
              {requests.map((request) => (
                <Row key={request.id} request={request} />
              ))}
            </Table>
          )}
          <Pagination page={list.page} perPage={perPage} total={total} />
        </>
      )}
    </Load>
  )
}

function Row({ request: { id, type, status, note, created_at, user_id, name, asker, handler, answerable } }: { request: Request }) {
  const { requests } = trpc.directory
  const approve = useMutation(
    requests.approve.mutationOptions({
      ...told,
      onSuccess: ({ type }) => toast(type === 'erase' ? 'Account erased.' : 'Approved. The person gets an email when the copy is ready.', 'success'),
    }),
  )
  const reject = useMutation(requests.reject.mutationOptions({ ...told, onSuccess: () => toast('Request rejected.', 'success') }))
  const about = `${requestTypes[type]}, ${name}`
  const pending = status === 'pending'
  const question = type === 'erase' ? `Erase ${name} for good? This cannot be undone.` : `Make a copy of the data of ${name}?`
  const state = (
    <>
      <Badge tone={tones[status]}>{requestStates[status]}</Badge>
      {handler && <span className="block text-sm text-muted">{handler}</span>}
      {status === 'processing' && answerable && <span className="block text-sm text-muted sm:min-w-40">Taking too long. Is the queue worker running?</span>}
    </>
  )
  return (
    <tr>
      <th scope="row" className="sm:min-w-36">
        <TextLink to={`/admin/users/${user_id}`}>{name}</TextLink>
        <span className="block text-sm font-normal sm:hidden">
          {requestTypes[type]}, <Time value={created_at} only="day" />
        </span>
        {note && <span className="block text-sm font-normal wrap-anywhere text-muted">{note}</span>}
        <span className="mt-1 block font-normal sm:hidden">{state}</span>
      </th>
      <td className="min-w-32 max-sm:hidden">{requestTypes[type]}</td>
      <td className="max-sm:hidden">{asker}</td>
      <td className="whitespace-nowrap max-sm:hidden">
        <Time value={created_at} />
      </td>
      <td className="max-sm:hidden">{state}</td>
      <td className="w-px whitespace-nowrap">
        {answerable && (
          <span className="flex gap-2 max-sm:flex-col">
            <Button
              size="sm"
              variant="primary"
              busy={approve.isPending}
              aria-label={`${pending ? 'Approve' : 'Try again'}: ${about}`}
              confirm={pending || type === 'erase' ? question : undefined}
              onClick={() => approve.mutate({ requestId: id })}
            >
              {pending ? 'Approve' : 'Try again'}
            </Button>
            <Button size="sm" busy={reject.isPending} aria-label={`Reject: ${about}`} confirm="Reject this request?" onClick={() => reject.mutate({ requestId: id })}>
              Reject
            </Button>
          </span>
        )}
      </td>
    </tr>
  )
}

function NewRequest({ done }: { done: () => void }) {
  const form = useForm(newRequestForm, trpc.directory.requests.add.mutationOptions(), { values: { email: '', type: 'export', note: '' }, saved: 'Request added.', done })
  return (
    <Form form={form} className="flex flex-col gap-4">
      <Input label="Email address of the person" type="email" required autoComplete="off" {...form.field('email')} />
      <Select label="Type" options={requestTypes} {...form.field('type')} />
      <Textarea label="Note" rows={3} maxLength={1000} {...form.field('note')} />
      <FormButtons>Add</FormButtons>
    </Form>
  )
}
