import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { cohortForm } from '../../../shared/directory.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import {
  Badge,
  Button,
  Checkbox,
  EmptyState,
  Form,
  Input,
  Load,
  Modal,
  PageHeader,
  Pagination,
  SearchField,
  Table,
  Textarea,
  TextLink,
  toast,
  useForm,
  useList,
} from '../../ui/index.ts'
import { crumbs, FormButtons } from './parts.tsx'

type Cohort = Answer['directory']['cohorts']['list']['cohorts'][number]

export default function Cohorts() {
  const [list, setList] = useList({ q: '', page: 1 })
  const page = useQuery(trpc.directory.cohorts.list.queryOptions({ q: list.q.slice(0, 100), page: list.page || 1 }, { placeholderData: keepPreviousData }))
  const remove = useMutation(trpc.directory.cohorts.remove.mutationOptions({ ...told, onSuccess: () => toast('Cohort deleted.', 'success') }))
  return (
    <Load query={page} whole>
      {({ cohorts, total, perPage }) => (
        <>
          <PageHeader
            title="Cohorts"
            breadcrumbs={crumbs('Users', { label: 'Cohorts' })}
            actions={
              <Modal
                title="Add new cohort"
                trigger={
                  <Button variant="primary" icon="plus">
                    Add new cohort
                  </Button>
                }
              >
                {(close) => <CohortForm cohort={null} done={close} />}
              </Modal>
            }
          >
            Groups of people across the whole site, such as a year group. Use one to find or enrol them together.
          </PageHeader>
          <div className="mb-4">
            <SearchField label="Search by name or ID" value={list.q} onChange={(q) => setList({ q })} />
          </div>
          {total === 0 ? (
            <EmptyState icon="user-group" title={list.q ? 'No cohort matches' : 'No cohorts yet'} />
          ) : (
            <Table
              label="Cohorts"
              head={
                <>
                  <th scope="col">Name</th>
                  <th scope="col" className="max-sm:hidden">
                    Cohort ID
                  </th>
                  <th scope="col">Size</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </>
              }
            >
              {cohorts.map((cohort) => (
                <tr key={cohort.id}>
                  <th scope="row">
                    <span className="flex flex-wrap items-center gap-2">
                      <TextLink to={`/admin/cohorts/${cohort.id}`}>{cohort.name}</TextLink>
                      {!cohort.visible && <Badge>Hidden from teachers</Badge>}
                    </span>
                    {cohort.description && <span className="line-clamp-2 text-sm font-normal wrap-anywhere text-muted">{cohort.description}</span>}
                  </th>
                  <td className="max-sm:hidden">{cohort.code}</td>
                  <td>{cohort.size}</td>
                  <td className="w-px whitespace-nowrap">
                    <Button size="sm" variant="ghost" icon="user-plus" to={`/admin/cohorts/${cohort.id}`} aria-label={`Members of ${cohort.name}`} />
                    <Modal title="Edit cohort" trigger={<Button size="sm" variant="ghost" icon="pencil-square" aria-label={`Edit ${cohort.name}`} />}>
                      {(close) => <CohortForm cohort={cohort} done={close} />}
                    </Modal>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon="trash"
                      aria-label={`Delete ${cohort.name}`}
                      confirm={`Delete ${cohort.name}? The people keep their accounts and courses.`}
                      onClick={() => remove.mutate({ cohortId: cohort.id })}
                    />
                  </td>
                </tr>
              ))}
            </Table>
          )}
          <Pagination page={list.page} perPage={perPage} total={total} />
        </>
      )}
    </Load>
  )
}

function CohortForm({ cohort, done }: { cohort: Cohort | null; done: () => void }) {
  const { name = '', code = null, description = null, visible = true } = cohort ?? {}
  const form = useForm(cohortForm, trpc.directory.cohorts.save.mutationOptions(), {
    values: { name, code, description, visible },
    input: (form) => ({ cohortId: cohort?.id ?? null, form }),
    saved: 'Cohort saved.',
    done,
  })
  return (
    <Form form={form} className="flex flex-col gap-4">
      <Input label="Name" required maxLength={100} {...form.field('name')} />
      <Input label="Cohort ID" description="Optional. Your own short code, such as Y10-2026." maxLength={100} {...form.field('code')} />
      <Textarea label="Description" rows={3} maxLength={5000} {...form.field('description')} />
      <Checkbox label="Teachers can see this cohort" {...form.field('visible')} />
      <FormButtons />
    </Form>
  )
}
