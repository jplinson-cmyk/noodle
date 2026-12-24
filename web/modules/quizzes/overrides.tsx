import { useMutation, useQuery } from '@tanstack/react-query'
import { type ReactNode, useState } from 'react'
import { count, overrideInput } from '../../../shared/quizzes.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import {
  Button,
  Checkbox,
  DateTimeField,
  EmptyState,
  Form,
  Input,
  Modal,
  ModalButtons,
  ModalClose,
  Segments,
  Select,
  Submit,
  Table,
  Time,
  useForm,
  useList,
} from '../../ui/index.ts'
import { told } from '../questions/parts.tsx'

type Page = Answer['quizzes']['overrides']
type Override = Page['overrides'][number]
type Kind = 'user' | 'group'

const dates = { opens_at: 'Open the quiz', due_at: 'Due date', closes_at: 'Close the quiz' } as const
const columns = Object.keys(dates) as (keyof typeof dates)[]
const limitWords = (minutes: number | null) => (minutes ? count(minutes, 'minute') : 'No limit')

/** Other dates, more time, more attempts or an own password for one student or one group. */
export default function OverridesPage() {
  const activityId = useNumber('activity')
  const [list, setList] = useList({ for: 'user' })
  const kind: Kind = list.for === 'group' ? 'group' : 'user'
  const query = useQuery(trpc.quizzes.overrides.queryOptions({ activityId, kind }))
  return (
    <ActivityPage activityId={activityId} query={query} heading="Overrides">
      {(page) => <Overrides activityId={activityId} kind={kind} page={page} toKind={(kind) => setList({ for: kind })} />}
    </ActivityPage>
  )
}

function Overrides({ activityId, kind, page: { normal, people, overrides }, toKind }: { activityId: number; kind: Kind; page: Page; toKind: (kind: string) => void }) {
  /** What the dialog is about: one override, or a new one. */
  const [open, setOpen] = useState<Override | 'new' | null>(null)
  const remove = useMutation(trpc.quizzes.deleteOverride.mutationOptions(told('Override deleted.')))
  const add = `Add ${kind} override`
  const asQuiz = <span className="whitespace-nowrap text-muted">As the quiz</span>
  return (
    <>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <Segments label="Kind of override" value={kind} onChange={toKind} options={{ user: 'User overrides', group: 'Group overrides' }} />
        <Button variant="primary" disabled={people.length === 0} onClick={() => setOpen('new')}>
          {add}
        </Button>
      </div>
      {overrides.length === 0 ? (
        <EmptyState icon="adjustments-horizontal" title={`No ${kind} overrides yet`}>
          {kind === 'user'
            ? 'Give one student other dates, more time, more attempts or their own password.'
            : people.length === 0
              ? 'This course has no groups.'
              : 'Give a whole group other dates, more time, more attempts or their own password.'}
        </EmptyState>
      ) : (
        <Table
          label={kind === 'user' ? 'User overrides' : 'Group overrides'}
          head={
            <>
              {[kind === 'user' ? 'User' : 'Group', 'Open', 'Due', 'Close', 'Time limit', 'Attempts', 'Password'].map((label) => (
                <th key={label} scope="col">
                  {label}
                </th>
              ))}
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </>
          }
        >
          {overrides.map((override) => (
            <tr key={override.id}>
              <th scope="row">{override.name}</th>
              {columns.map((column) => (
                <td key={column}>{override[column] ? <Time value={override[column]} /> : asQuiz}</td>
              ))}
              <td className="whitespace-nowrap">{override.minutes === null ? asQuiz : limitWords(override.minutes)}</td>
              <td>{override.attempts === null ? asQuiz : override.attempts || 'Unlimited'}</td>
              <td>{override.has_password ? 'Own password' : asQuiz}</td>
              <td className="whitespace-nowrap">
                <Button size="sm" variant="ghost" icon="pencil" aria-label={`Edit the override for ${override.name}`} onClick={() => setOpen(override)} />
                <Button
                  size="sm"
                  variant="ghost"
                  icon="trash"
                  confirm="Delete this override? The settings of the quiz apply again, also to an attempt that is running now."
                  aria-label={`Delete the override for ${override.name}`}
                  onClick={() => remove.mutate({ activityId, id: override.id })}
                />
              </td>
            </tr>
          ))}
        </Table>
      )}
      <Modal
        title={open === 'new' ? add : 'Edit override'}
        description="Leave a field empty to keep the setting of the quiz."
        size="lg"
        open={open !== null}
        onOpenChange={() => setOpen(null)}
      >
        {open && <OverrideForm activityId={activityId} kind={kind} normal={normal} people={people} override={open === 'new' ? null : open} close={() => setOpen(null)} />}
      </Modal>
    </>
  )
}

const upTo = (most: number) => Array.from({ length: most }, (_, i) => ({ value: i + 1, label: String(i + 1) }))

function OverrideForm({
  activityId,
  kind,
  normal,
  people,
  override,
  close,
}: Pick<Page, 'normal' | 'people'> & { activityId: number; kind: Kind; override: Override | null; close: () => void }) {
  const form = useForm(overrideInput, trpc.quizzes.saveOverride.mutationOptions(), {
    values: {
      who: null,
      ...(override?.typed ?? { opens_at: null, due_at: null, closes_at: null }),
      minutes: override?.minutes ?? null,
      attempts: override?.attempts ?? null,
      password: '',
      drop_password: false,
    },
    input: (values) => ({ ...values, activityId, kind, id: override?.id ?? null }),
    saved: 'Override saved.',
    done: close,
  })
  const whose = kind === 'user' ? 'User' : 'Group'
  const quiz = (value: ReactNode) => <>The quiz: {value}</>
  return (
    <Form form={form} className="space-y-5">
      {override ? (
        <p>
          <strong>{whose}:</strong> {override.name}
        </p>
      ) : (
        <Select label={whose} empty="Choose..." options={people.map(({ id, name }) => ({ value: id, label: name }))} {...form.field('who')} />
      )}
      <div className="grid gap-5 sm:grid-cols-2">
        {columns.map((column) => (
          <DateTimeField key={column} label={dates[column]} description={quiz(normal[column] ? <Time value={normal[column]} /> : 'no date')} {...form.field(column)} />
        ))}
        <Input
          type="number"
          min={0}
          inputClass="max-w-40"
          label="Time limit in minutes"
          description={<>{quiz(limitWords(normal.minutes))}. 0 means no limit.</>}
          {...form.field('minutes')}
        />
        <Select
          label="Attempts allowed"
          description={quiz(normal.attempts ?? 'Unlimited')}
          empty="As the quiz"
          options={[{ value: 0, label: 'Unlimited' }, ...upTo(Math.max(10, override?.attempts ?? 0))]}
          {...form.field('attempts')}
        />
        <div>
          <Input
            type="password"
            autoComplete="new-password"
            label="Password"
            description={override?.has_password ? 'One is set. Type a new one to replace it.' : quiz(normal.has_password ? 'has a password' : 'no password')}
            {...form.field('password')}
          />
          {override?.has_password && <Checkbox className="mt-2" label="Remove the password of this override" {...form.field('drop_password')} />}
        </div>
      </div>
      <ModalButtons>
        <ModalClose>
          <Button>Cancel</Button>
        </ModalClose>
        <Submit />
      </ModalButtons>
    </Form>
  )
}
