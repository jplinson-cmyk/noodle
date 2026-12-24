import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { allocationDefaults, allocationSchema, allocationText } from '../../../shared/workshop.ts'
import { type Answer, trpc } from '../../app/api.ts'
import {
  Alert,
  Badge,
  type BoundForm,
  Button,
  Card,
  Checkbox,
  EmptyState,
  ErrorText,
  Form,
  Input,
  Pagination,
  RadioGroup,
  Select,
  Submit,
  Table,
  Time,
  toast,
  useForm,
  useList,
} from '../../ui/index.ts'
import { GroupPicker, useNumber, WorkshopPage } from './parts.tsx'

type Page = Answer['workshop']['allocations']
type Plan = NonNullable<Page['plan']>
const methods = { manual: 'Manual allocation', random: 'Random allocation', scheduled: 'Scheduled allocation' }

/** Who assesses whose work: by hand, at random, or at random once the submission deadline has passed. */
export default function AllocationsPage() {
  const activityId = useNumber('activity')
  const [list, setList] = useList({ method: 'manual', group: 0, page: 1 })
  const page = useQuery(trpc.workshop.allocations.queryOptions({ activityId, group: list.group || null, page: list.page || 1 }, { placeholderData: keepPreviousData }))
  const title = 'Submissions allocation'
  return (
    <WorkshopPage activityId={activityId} query={page} here={() => title} tabTitle={(here, name) => `${here}: ${name}`}>
      {(page) => {
        // The address can ask for a way that does not exist or that this person may not use.
        const method = page.plan && list.method in methods ? list.method : 'manual'
        return (
          <>
            <h2 className="text-xl font-bold text-ink">{title}</h2>
            {(page.phase === 'evaluation' || page.phase === 'closed') && (
              <Alert tone="warning">Students can no longer assess. Work that you allocate now counts as 0 in the grade for assessment.</Alert>
            )}
            {page.plan && <RadioGroup label="Way of allocating" options={methods} value={method} onChange={(method: string) => setList({ method })} />}
            {page.plan && method === 'random' && <Random activityId={activityId} page={page} done={() => setList({ method: 'manual' })} />}
            {page.plan && method === 'scheduled' && <Scheduled activityId={activityId} page={page} plan={page.plan} />}
            {method === 'manual' && (
              <>
                <Card>
                  {page.authors.length === 0 ? (
                    <p className="text-muted">Nobody has handed in work yet, so there is nothing to allocate.</p>
                  ) : (
                    <ByHand activityId={activityId} page={page} />
                  )}
                </Card>
                <GroupPicker groups={page.groups} onChange={(group) => setList({ group })} />
                {page.total === 0 ? (
                  <EmptyState icon="users" title="No students here yet" />
                ) : (
                  <div>
                    <People activityId={activityId} rows={page.rows} />
                    <Pagination page={list.page || 1} perPage={page.perPage} total={page.total} />
                  </div>
                )}
              </>
            )}
          </>
        )
      }}
    </WorkshopPage>
  )
}

const pairSchema = z.object({ author: z.number({ error: 'Choose a person.' }), reviewer: z.number({ error: 'Choose a person.' }) })

function ByHand({ activityId, page: { authors, reviewers } }: { activityId: number; page: Page }) {
  const form = useForm(pairSchema, trpc.workshop.allocate.mutationOptions(), {
    values: { author: null, reviewer: null } as never,
    input: (pair) => ({ activityId, ...pair }),
    saved: 'Allocated.',
    // The next assessor of the same work.
    done: (): void => form.set('reviewer', null as never),
  })
  const people = (list: { id: number; name: string }[]) => list.map(({ id, name }) => ({ value: id, label: name }))
  return (
    <Form form={form} className="flex flex-wrap items-start gap-4">
      <Select className="min-w-0 flex-1 basis-56" label="Work of" empty="Choose a person" options={people(authors)} {...form.field('author')} />
      <Select className="min-w-0 flex-1 basis-56" label="Is assessed by" empty="Choose a person" options={people(reviewers)} {...form.field('reviewer')} />
      <Submit className="mt-7">Add</Submit>
    </Form>
  )
}

function Random({ activityId, page, done }: { activityId: number; page: Page; done: () => void }) {
  const form = useForm(allocationSchema, trpc.workshop.allocateAtRandom.mutationOptions(), {
    values: allocationDefaults,
    input: (options) => ({ activityId, ...options }),
    done: (result) => {
      toast(allocationText(result), result.missing > 0 ? 'info' : 'success')
      done()
    },
  })
  return (
    <Card>
      <Form form={form}>
        <Options form={form} page={page} />
        <div>
          <Submit>Allocate now</Submit>
        </div>
      </Form>
    </Card>
  )
}

const planSchema = allocationSchema.extend({ enabled: z.boolean() })

function Scheduled({ activityId, page, plan }: { activityId: number; page: Page; plan: Plan }) {
  const form = useForm(planSchema, trpc.workshop.schedule.mutationOptions(), {
    values: { enabled: plan.enabled, ...plan.options },
    input: (values) => ({ activityId, ...values }),
    saved: 'Saved.',
  })
  return (
    <Card>
      <Form form={form}>
        <div className="space-y-2">
          <Checkbox label="Allocate at random when the submission phase ends" {...form.field('enabled')} />
          <p className="text-sm text-muted">
            {page.due_at ? (
              <>
                Submissions deadline: <Time value={page.due_at} />
              </>
            ) : (
              'This needs a due date for submissions.'
            )}
          </p>
          {plan.outcome && <Alert tone="success">This has run. {plan.outcome} Save again to let it run once more.</Alert>}
        </div>
        <Options form={form} page={page} />
        <div>
          <Submit>Save changes</Submit>
        </div>
      </Form>
    </Card>
  )
}

const Options = ({ form, page: { groups, self_assessment } }: { form: BoundForm; page: Page }) => (
  <>
    <div className="flex flex-wrap items-start gap-4">
      <Input type="number" min={1} max={30} className="w-40" label="Number of reviews" {...form.field('count')} />
      <Select className="w-48" label="For each" options={{ submission: 'Submission', reviewer: 'Assessor' }} {...form.field('per')} />
    </div>
    {groups.mode === 'separate' && <p className="text-muted">Students only assess the work of people in their own group.</p>}
    {groups.mode === 'visible' && <Checkbox label="Do not let people assess someone in their own group" {...form.field('other_groups')} />}
    <Checkbox label="Remove current allocations first" description="Assessments that are already done stay." {...form.field('replace')} />
    <Checkbox label="Students can assess without having handed in anything" {...form.field('without_submission')} />
    {self_assessment && <Checkbox label="Add self-assessments" {...form.field('self')} />}
  </>
)

function People({ activityId, rows }: { activityId: number; rows: Page['rows'] }) {
  const remove = useMutation(trpc.workshop.deallocate.mutationOptions({ onSuccess: () => toast('Allocation removed.', 'success') }))
  return (
    <>
      <ErrorText className="mb-2">{remove.error?.message}</ErrorText>
      <Table
        label="Allocations"
        head={
          <>
            <th scope="col">Participant</th>
            <th scope="col">Is assessed by</th>
            <th scope="col">Assesses</th>
          </>
        }
      >
        {rows.map(({ id, name, title, assessedBy, assesses }) => (
          <tr key={id}>
            <th scope="row">
              {name}
              <span className="block text-sm font-normal wrap-anywhere text-muted">{title ?? 'No submission'}</span>
            </th>
            <td>
              <ul className="space-y-1">
                {assessedBy.map((one) => (
                  <li key={one.id} className="flex items-center gap-1">
                    <span className="min-w-0">{one.name}</span>
                    {one.done && <Badge tone="success">Done</Badge>}
                    <Button
                      size="xs"
                      variant="ghost"
                      icon="x-mark"
                      busy={remove.isPending && remove.variables.id === one.id}
                      confirm={
                        one.done ? `This assessment is already done. Remove it with everything ${one.name} wrote? This cannot be undone.` : `Remove ${one.name} as assessor?`
                      }
                      aria-label={`Remove ${one.name} as assessor of ${name}`}
                      onClick={() => remove.mutate({ activityId, id: one.id })}
                    />
                  </li>
                ))}
              </ul>
            </td>
            <td>
              <ul className="space-y-1">
                {assesses.map((one) => (
                  <li key={one.id}>{one.name}</li>
                ))}
              </ul>
            </td>
          </tr>
        ))}
      </Table>
    </>
  )
}
