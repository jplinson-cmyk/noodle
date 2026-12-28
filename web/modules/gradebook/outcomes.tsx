import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { outcomeForm } from '../../../shared/gradebook.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import {
  ActivityIcon,
  Button,
  CheckboxGroup,
  EmptyState,
  Form,
  Heading,
  Input,
  Load,
  Markdown,
  MarkdownField,
  Modal,
  ModalButtons,
  Select,
  Submit,
  Table,
  TextLink,
  toast,
  useForm,
} from '../../ui/index.ts'
import { CoursePage, PageMenu } from './parts.tsx'

type Data = Answer['gradebook']['outcomes']
type Outcome = Data['outcomes'][number]

const heading = 'Learning outcomes'

/** What students can do after this course. Everyone in the course reads it. */
export default function Outcomes() {
  const courseId = useNumber('course')
  const outcomes = useQuery(trpc.gradebook.outcomes.queryOptions({ courseId }))
  const [open, setOpen] = useState<Outcome | 'new' | null>(null)
  const remove = useMutation(trpc.gradebook.deleteOutcome.mutationOptions({ ...told, onSuccess: () => toast('Learning outcome deleted.', 'success') }))
  return (
    <Load query={outcomes} whole>
      {({ isStaff, outcomes, choices }) => (
        <CoursePage heading={heading} isStaff={isStaff}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            {isStaff ? <PageMenu courseId={courseId} heading={heading} canManage={choices !== null} /> : <Heading>{heading}</Heading>}
            {choices && (
              <Button variant="primary" icon="plus" onClick={() => setOpen('new')}>
                Add outcome
              </Button>
            )}
          </div>
          {outcomes.length === 0 ? (
            <EmptyState icon="light-bulb" title="No learning outcomes yet">
              {choices ? 'Describe what students can do after this course, then link the activities where they practise it.' : 'Your teacher has not added any.'}
            </EmptyState>
          ) : (
            <Table
              label={heading}
              head={
                <>
                  <th scope="col">Outcome</th>
                  <th scope="col">Scale</th>
                  <th scope="col">Activities</th>
                  {choices && <th scope="col">Actions</th>}
                </>
              }
            >
              {outcomes.map((outcome) => (
                <tr key={outcome.id} className="align-top">
                  <th scope="row" className="min-w-56">
                    <span className="font-bold">{outcome.short_name}</span>
                    <span className="block">{outcome.name}</span>
                    {outcome.description && (
                      <div className="text-sm">
                        <Markdown text={outcome.description} />
                      </div>
                    )}
                  </th>
                  <td>{outcome.scale ?? 'None'}</td>
                  <td className="min-w-48">
                    {outcome.activities.map(({ id, title, icon, category }) => (
                      <TextLink key={id} to={`/activities/${id}`} className="flex items-center gap-2 py-1">
                        <ActivityIcon icon={icon} category={category} size={24} />
                        {title}
                      </TextLink>
                    ))}
                    {outcome.activities.length === 0 && <span className="text-muted">None</span>}
                  </td>
                  {choices && (
                    <td className="whitespace-nowrap">
                      <Button size="sm" variant="ghost" icon="pencil-square" aria-label={`Edit ${outcome.short_name}`} onClick={() => setOpen(outcome)} />
                      <Button
                        size="sm"
                        variant="ghost"
                        icon="trash"
                        aria-label={`Delete ${outcome.short_name}`}
                        confirm={`Delete the outcome ${outcome.short_name}?`}
                        onClick={() => remove.mutate({ courseId, outcomeId: outcome.id })}
                      />
                    </td>
                  )}
                </tr>
              ))}
            </Table>
          )}
          <Modal title={open === 'new' ? 'Add outcome' : 'Edit outcome'} open={open !== null} onOpenChange={() => setOpen(null)}>
            {open && choices && <OutcomeForm courseId={courseId} outcome={open === 'new' ? null : open} choices={choices} close={() => setOpen(null)} />}
          </Modal>
        </CoursePage>
      )}
    </Load>
  )
}

function OutcomeForm({ courseId, outcome, choices, close }: { courseId: number; outcome: Outcome | null; choices: NonNullable<Data['choices']>; close: () => void }) {
  const form = useForm(outcomeForm, trpc.gradebook.saveOutcome.mutationOptions(), {
    values: {
      name: outcome?.name ?? '',
      short_name: outcome?.short_name ?? '',
      description: outcome?.description ?? '',
      scale_id: outcome?.scale_id ?? null,
      linked: outcome?.activities.map(({ id }) => id) ?? [],
    },
    input: (values) => ({ courseId, outcomeId: outcome?.id ?? null, ...values }),
    saved: 'Learning outcome saved.',
    done: close,
  })
  return (
    <Form form={form}>
      <Input label="Full name" maxLength={200} required {...form.field('name')} />
      <Input label="Short name" maxLength={60} required {...form.field('short_name')} />
      <MarkdownField label="Description" rows={3} {...form.field('description')} />
      <Select label="Scale" empty="None" description="Optional." options={choices.scales.map(({ id, name }) => ({ value: id, label: name }))} {...form.field('scale_id')} />
      {choices.activities.length > 0 && (
        <div className="max-h-60 overflow-y-auto rounded-md border border-line p-3">
          <CheckboxGroup label="Activities" options={choices.activities.map(({ id, title }) => ({ value: id, label: title }))} {...form.field('linked')} />
        </div>
      )}
      <ModalButtons>
        <Submit>Save</Submit>
      </ModalButtons>
    </Form>
  )
}
