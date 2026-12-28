import { useQuery } from '@tanstack/react-query'
import type { ReactElement } from 'react'
import { categoryForm } from '../../../shared/gradebook.ts'
import { AGGREGATIONS, type Aggregation, DISPLAYS } from '../../../shared/grades.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Checkbox, DateTimeField, Form, Input, Load, Modal, ModalButtons, Select, Submit, useForm } from '../../ui/index.ts'
import { decimalOptions, once } from './parts.tsx'

/** categoryId: null for a new one, 0 for the course total. With a trigger it opens by itself. */
export function CategoryDialog({
  courseId,
  categoryId,
  onSaved,
  ...opens
}: {
  courseId: number
  categoryId: number | null
  trigger?: ReactElement
  open?: boolean
  onOpenChange?: (open: boolean) => void
  onSaved?: () => void
}) {
  return (
    <Modal title={categoryId === null ? 'Add category' : categoryId === 0 ? 'Edit course total' : 'Edit category'} size="lg" {...opens}>
      {(close) => (
        <Loaded
          courseId={courseId}
          categoryId={categoryId}
          done={() => {
            onSaved?.()
            close()
          }}
        />
      )}
    </Modal>
  )
}

function Loaded({ courseId, categoryId, done }: { courseId: number; categoryId: number | null; done: () => void }) {
  const category = useQuery(trpc.gradebook.category.queryOptions({ courseId, categoryId }, once))
  return <Load query={category}>{(category) => <CategoryForm courseId={courseId} categoryId={categoryId} category={category} done={done} />}</Load>
}

const methods = Object.entries(AGGREGATIONS).map(([value, { label }]) => ({ value, label }))

function CategoryForm({ courseId, categoryId, category, done }: { courseId: number; categoryId: number | null; category: Answer['gradebook']['category']; done: () => void }) {
  const isTotal = categoryId === 0
  const form = useForm(categoryForm, trpc.gradebook.saveCategory.mutationOptions(), {
    values: category.form,
    input: (form) => ({ courseId, categoryId, form }),
    saved: isTotal ? 'Course total saved.' : 'Category saved.',
    done,
  })
  const aggregation = form.values.aggregation as Aggregation
  const asUsual = isTotal ? 'Site default' : 'Course default'
  return (
    <Form form={form}>
      {!isTotal && <Input label="Category name" maxLength={200} required {...form.field('name')} />}
      <Select label="Aggregation" options={methods} description={AGGREGATIONS[aggregation].help} {...form.field('aggregation')} />
      <Checkbox label="Leave out empty grades" description="When this is off, work without a mark counts as 0." {...form.field('exclude_empty')} />
      <div className="grid items-start gap-6 sm:grid-cols-2">
        <Input label="Drop the lowest" type="number" min={0} max={100} {...form.field('drop_lowest')} />
        <Input label="Keep the highest" type="number" min={0} max={100} description="0 keeps all." {...form.field('keep_highest')} />
      </div>
      <div className="grid items-start gap-6 sm:grid-cols-3">
        {aggregation !== 'natural' && (
          <>
            <Input label="Maximum grade of the total" type="number" step="any" required {...form.field('max_points')} />
            <Input label="Minimum grade of the total" type="number" step="any" {...form.field('min_points')} />
          </>
        )}
        <Input label="Grade to pass" type="number" step="any" description="Optional." {...form.field('pass_points')} />
      </div>

      {isTotal ? (
        <Checkbox
          label="Hide totals while a grade is hidden"
          description="Students see no total as long as one of their grades is hidden. When this is off, the total leaves hidden grades out."
          {...form.field('hides_partial_total')}
        />
      ) : (
        <>
          <Select
            label="Parent category"
            empty="Directly in the course"
            options={category.parents.map(({ id, name }) => ({ value: id, label: name }))}
            {...form.field('parent_id')}
          />
          <Input label="Weight" type="number" step="any" inputClass="max-w-40" description="Leave empty to work it out from the maximum grade." {...form.field('weight')} />
          <Checkbox label="Extra credit" {...form.field('extra_credit')} />
          <Checkbox
            label="Released: students can see the marks inside"
            description="Changing this changes everything inside too. What you add to a hidden category later is hidden as well."
            {...form.field('is_visible')}
          />
          {!form.values.is_visible && <DateTimeField label="Hidden until" description="Optional. Leave empty to keep it hidden." {...form.field('hidden_until')} />}
          <Checkbox label="Locked: nobody can change the grades inside" {...form.field('locked')} />
        </>
      )}

      <div className="grid items-start gap-6 sm:grid-cols-2">
        <Select label={isTotal ? 'Show grades in this course as' : 'Show the total as'} empty={asUsual} options={DISPLAYS} {...form.field('display')} />
        <Select label="Decimal places" empty={asUsual} options={decimalOptions} {...form.field('decimals')} />
      </div>
      <ModalButtons>
        <Submit>Save</Submit>
      </ModalButtons>
    </Form>
  )
}
