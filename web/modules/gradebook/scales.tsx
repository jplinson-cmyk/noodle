import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useParams } from 'react-router'
import { scaleForm } from '../../../shared/gradebook.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Button, Form, Heading, Input, Load, Modal, ModalButtons, PageHeader, Submit, Table, Textarea, toast, useForm } from '../../ui/index.ts'
import { StaffPage, type StaffProps, siteCrumbs } from './parts.tsx'

type Scale = Answer['gradebook']['scales']['own'][number]

/** Words in place of marks: the scales of one course, or those of the site. */
export default function ScalesPage() {
  return useParams().course === undefined ? <SiteScales /> : <StaffPage heading="Scales" manages page={Scales} actions={({ courseId }) => <AddScale courseId={courseId} />} />
}

const AddScale = ({ courseId }: { courseId: number | null }) => (
  <Modal
    title="Add a scale"
    trigger={
      <Button variant="primary" icon="plus">
        Add a scale
      </Button>
    }
  >
    {(close) => <ScaleForm courseId={courseId} scale={null} close={close} />}
  </Modal>
)

function SiteScales() {
  const scales = useQuery(trpc.gradebook.scales.queryOptions({ courseId: null }))
  return (
    <Load query={scales} whole>
      {({ own }) => (
        <>
          <PageHeader title="Scales" breadcrumbs={siteCrumbs('Scales')} actions={<AddScale courseId={null} />}>
            Every course can use these scales.
          </PageHeader>
          <Section title="Site scales" courseId={null} scales={own} canChange />
        </>
      )}
    </Load>
  )
}

function Scales({ courseId }: StaffProps) {
  const scales = useQuery(trpc.gradebook.scales.queryOptions({ courseId }))
  return (
    <Load query={scales}>
      {({ own, shared }) => (
        <div className="space-y-8">
          <Section title="Scales of this course" courseId={courseId} scales={own} canChange />
          <Section title="Site scales" courseId={courseId} scales={shared} />
        </div>
      )}
    </Load>
  )
}

function Section({ title, courseId, scales, canChange }: { title: string; courseId: number | null; scales: Scale[]; canChange?: boolean }) {
  const [edited, setEdited] = useState<Scale | null>(null)
  const remove = useMutation(trpc.gradebook.deleteScale.mutationOptions({ ...told, onSuccess: () => toast('Scale deleted.', 'success') }))
  return (
    <section className="space-y-3">
      <Heading level={courseId === null ? 2 : 3}>{title}</Heading>
      {scales.length === 0 ? (
        <p className="text-muted">None yet.</p>
      ) : (
        <Table
          label={title}
          head={
            <>
              <th scope="col">Scale</th>
              <th scope="col">Words, lowest first</th>
              {canChange && <th scope="col">Actions</th>}
            </>
          }
        >
          {scales.map((scale) => (
            <tr key={scale.id}>
              <th scope="row" className="min-w-40">
                {scale.name}
                {scale.description && <span className="block text-sm text-muted">{scale.description}</span>}
              </th>
              <td className="min-w-40">{scale.words.join(', ')}</td>
              {canChange && (
                <td className="whitespace-nowrap">
                  <Button size="sm" variant="ghost" icon="pencil-square" aria-label={`Edit ${scale.name}`} onClick={() => setEdited(scale)} />
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="trash"
                    aria-label={`Delete ${scale.name}`}
                    confirm={`Delete the scale ${scale.name}?`}
                    onClick={() => remove.mutate({ courseId, scaleId: scale.id })}
                  />
                </td>
              )}
            </tr>
          ))}
        </Table>
      )}
      <Modal title="Edit scale" open={edited !== null} onOpenChange={() => setEdited(null)}>
        {edited && <ScaleForm courseId={courseId} scale={edited} close={() => setEdited(null)} />}
      </Modal>
    </section>
  )
}

function ScaleForm({ courseId, scale, close }: { courseId: number | null; scale: Scale | null; close: () => void }) {
  const form = useForm(scaleForm, trpc.gradebook.saveScale.mutationOptions(), {
    values: { name: scale?.name ?? '', words: scale?.words.join('\n') ?? '', description: scale?.description ?? '' },
    input: (values) => ({ courseId, scaleId: scale?.id ?? null, ...values }),
    saved: 'Scale saved.',
    done: close,
  })
  return (
    <Form form={form}>
      <Input label="Name" maxLength={150} required {...form.field('name')} />
      <Textarea label="Words" rows={5} required description="One on each line, from lowest to highest." {...form.field('words')} />
      <Textarea label="Description" rows={2} {...form.field('description')} />
      <ModalButtons>
        <Submit>Save</Submit>
      </ModalButtons>
    </Form>
  )
}
