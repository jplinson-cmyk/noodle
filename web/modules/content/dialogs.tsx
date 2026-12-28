import { useQuery } from '@tanstack/react-query'
import { sectionInput } from '../../../shared/content.ts'
import { type Answer, api, trpc } from '../../app/api.ts'
import { Button, Form, FormSection, Input, LinkButton, Load, MarkdownField, Modal, ModalButtons, ModalClose, Submit, useForm } from '../../ui/index.ts'
import { type Row, type Section, share, useAct } from './outline.ts'
import { Restrictions } from './restrictions.tsx'

// ---- Moving with a list of places, for whoever does not drag

type Moving = { what: 'section' | 'activity'; ids: number[] }

export function MoveDialog({
  courseId,
  sections,
  moving: { what, ids },
  onClose,
  onMoved,
}: {
  courseId: number
  sections: Section[]
  moving: Moving
  onClose: () => void
  onMoved: () => void
}) {
  const act = useAct()
  const rows = sections.flatMap((section) => section.activities)
  // A subsection cannot go inside another one.
  const intoSubsections = !rows.some((row) => row.inside && ids.includes(row.id))
  const move = (work: () => Promise<unknown>) => {
    onClose()
    act(async () => {
      await work()
      share({ said: 'Moved.' })
      onMoved()
    })
  }
  const toActivity = (sectionId: number, afterId: number | null) => move(() => api.content.moveActivities.mutate({ courseId, ids, sectionId, afterId }))

  const places = (sectionId: number, name: string, inside: Row[]) => (
    <>
      <LinkButton className="min-h-9 font-bold" onClick={() => toActivity(sectionId, null)}>
        To the top of {name}
      </LinkButton>
      <ul className="ms-6 space-y-1">
        {inside
          .filter((row) => !ids.includes(row.id))
          .map((row) => (
            <li key={row.id}>
              <LinkButton className="min-h-9" onClick={() => toActivity(sectionId, row.id)}>
                After {row.title}
              </LinkButton>
              {row.inside && intoSubsections && <div className="ms-6">{places(row.inside.id, row.title, row.inside.activities)}</div>}
            </li>
          ))}
      </ul>
    </>
  )

  return (
    <Modal title={what === 'section' ? 'Move section' : 'Move activity'} description="Choose the new place." open onOpenChange={onClose}>
      <ul className="space-y-1">
        {what === 'section'
          ? sections
              .filter((section) => !ids.includes(section.id))
              .map((section) => (
                <li key={section.id}>
                  <LinkButton className="min-h-9" onClick={() => move(() => api.content.moveSections.mutate({ courseId, ids, afterId: section.id }))}>
                    After {section.title}
                  </LinkButton>
                </li>
              ))
          : sections.map((section) => <li key={section.id}>{places(section.id, section.title, section.activities)}</li>)}
      </ul>
    </Modal>
  )
}

// ---- Settings of a section

export function SectionSettings({ sectionId, onClose }: { sectionId: number; onClose: () => void }) {
  const form = useQuery(trpc.content.sectionForm.queryOptions({ sectionId }, { gcTime: 0 }))
  return (
    <Modal title="Section settings" size="lg" open onOpenChange={onClose}>
      <Load query={form}>{(form) => <SectionForm sectionId={sectionId} form={form} onClose={onClose} />}</Load>
    </Modal>
  )
}

function SectionForm({ sectionId, form: { values, defaultTitle, restrictions }, onClose }: { sectionId: number; form: Answer['content']['sectionForm']; onClose: () => void }) {
  const form = useForm(sectionInput, trpc.content.saveSection.mutationOptions(), { values, input: (values) => ({ sectionId, ...values }), done: onClose })
  return (
    <Form form={form}>
      <Input label="Section name" maxLength={200} description={`Leave it empty to use the default name: ${defaultTitle}`} {...form.field('title')} />
      <MarkdownField label="Description" {...form.field('summary')} />
      {restrictions && (
        <FormSection title="Restrict access" open={values.availability.conditions.length > 0}>
          <Restrictions form={form.part('availability')} choices={restrictions} problem={form.errors.availability} />
        </FormSection>
      )}
      <ModalButtons>
        <ModalClose>
          <Button>Cancel</Button>
        </ModalClose>
        <Submit>Save changes</Submit>
      </ModalButtons>
    </Form>
  )
}
