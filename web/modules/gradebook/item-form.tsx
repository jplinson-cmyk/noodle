import { useQuery } from '@tanstack/react-query'
import type { ReactElement } from 'react'
import { itemForm, TYPE_LABELS } from '../../../shared/gradebook.ts'
import { DISPLAYS } from '../../../shared/grades.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Checkbox, DateTimeField, Form, FormSection, Input, Load, Modal, ModalButtons, Select, Submit, Textarea, useForm } from '../../ui/index.ts'
import { decimalOptions, once } from './parts.tsx'

/** itemId null: a new one. With a trigger it opens by itself. */
export function ItemDialog({
  courseId,
  itemId,
  onSaved,
  ...opens
}: {
  courseId: number
  itemId: number | null
  trigger?: ReactElement
  open?: boolean
  onOpenChange?: (open: boolean) => void
  onSaved?: () => void
}) {
  return (
    <Modal title={itemId === null ? 'Add grade item' : 'Edit grade item'} size="lg" {...opens}>
      {(close) => (
        <Loaded
          courseId={courseId}
          itemId={itemId}
          done={() => {
            onSaved?.()
            close()
          }}
        />
      )}
    </Modal>
  )
}

function Loaded({ courseId, itemId, done }: { courseId: number; itemId: number | null; done: () => void }) {
  const item = useQuery(trpc.gradebook.item.queryOptions({ courseId, itemId }, once))
  return <Load query={item}>{(item) => <ItemForm courseId={courseId} itemId={itemId} item={item} done={done} />}</Load>
}

function ItemForm({ courseId, itemId, item, done }: { courseId: number; itemId: number | null; item: Answer['gradebook']['item']; done: () => void }) {
  const form = useForm(itemForm, trpc.gradebook.saveItem.mutationOptions(), {
    values: item.form,
    input: (form) => ({ courseId, itemId, form }),
    saved: 'Grade item saved.',
    done,
  })
  const { type, is_visible } = form.values
  const takesPoints = type === 'value' || type === 'scale'
  return (
    <Form form={form}>
      {item.ofActivity ? (
        <p className="text-muted">{item.form.title}. Its name and grade type come from the activity.</p>
      ) : (
        <>
          <Input label="Item name" maxLength={200} required {...form.field('title')} />
          <Select label="Grade type" options={TYPE_LABELS} {...form.field('type')} />
          {type === 'scale' && (
            <Select
              label="Scale"
              required
              empty="Choose a scale"
              options={item.scales.map(({ id, name, words }) => ({ value: id, label: `${name}: ${words.join(', ')}` }))}
              {...form.field('scale_id')}
            />
          )}
        </>
      )}
      <Textarea label="Item info" rows={2} maxLength={2000} description="A note for the people who mark. Students do not see it." {...form.field('info')} />
      {takesPoints && (
        <div className="grid items-start gap-6 sm:grid-cols-3">
          {type === 'value' && <Input label="Maximum grade" type="number" step="any" required {...form.field('max_points')} />}
          {type === 'value' && !item.ofActivity && <Input label="Minimum grade" type="number" step="any" {...form.field('min_points')} />}
          <Input label="Grade to pass" type="number" step="any" description="Optional." {...form.field('pass_points')} />
        </div>
      )}
      <Select label="Category" empty="Directly in the course" options={item.categories.map(({ id, name }) => ({ value: id, label: name }))} {...form.field('category_id')} />
      {takesPoints && (
        <>
          <Input
            label="Weight"
            type="number"
            step="any"
            inputClass="max-w-40"
            description="Leave empty to work it out from the maximum grade. 0 means it does not count."
            {...form.field('weight')}
          />
          <Checkbox label="Extra credit" description="Adds to the category total, but nobody loses anything without it." {...form.field('extra_credit')} />
        </>
      )}
      <FormSection title="Display, hiding and locking">
        <Select label="Show grades as" empty="Course default" options={DISPLAYS} {...form.field('display')} />
        <Select label="Decimal places" empty="Course default" options={decimalOptions} {...form.field('decimals')} />
        <Input label="ID number" maxLength={100} description="Optional. Helps match this item to other systems." {...form.field('id_number')} />
        <Checkbox label="Released: students can see their marks" {...form.field('is_visible')} />
        {!is_visible && <DateTimeField label="Hidden until" description="Optional. Leave empty to keep it hidden." {...form.field('hidden_until')} />}
        <Checkbox label="Locked: nobody can change the grades" {...form.field('locked')} />
        <DateTimeField label="Lock after" description="Optional." {...form.field('lock_after')} />
      </FormSection>
      <ModalButtons>
        <Submit>Save</Submit>
      </ModalButtons>
    </Form>
  )
}
