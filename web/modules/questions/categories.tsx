import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { shorten } from '../../../shared/questions.ts'
import { categoryInput, deleteCategoryInput } from '../../../shared/questions-pages.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Badge, Button, Form, Heading, Input, MarkdownField, Modal, ModalButtons, ModalClose, Select, Submit, TextLink, useForm } from '../../ui/index.ts'
import { BankPage, categoryOptions, told, useKeepFocus } from './parts.tsx'

type Category = Answer['questions']['categories'][number]

export default function Categories() {
  const courseId = useNumber('course')
  const categories = useQuery(trpc.questions.categories.queryOptions({ courseId }))
  const [editing, setEditing] = useState<Category | null>(null)
  // A saved form starts anew.
  const [round, setRound] = useState(0)
  return (
    <BankPage query={categories} title="Question categories" crumbs={[{ label: 'Categories' }]}>
      {(all) => (
        <>
          <List courseId={courseId} all={all} edit={setEditing} />
          <CategoryForm
            key={`${editing?.id} ${round}`}
            courseId={courseId}
            category={editing}
            all={all}
            close={() => {
              setEditing(null)
              setRound(round + 1)
            }}
          />
        </>
      )}
    </BankPage>
  )
}

function List({ courseId, all, edit }: { courseId: number; all: Category[]; edit: (category: Category) => void }) {
  const [doomed, setDoomed] = useState<Category | null>(null)
  const pressed = useKeepFocus(all)
  const { mutate: move, isPending } = useMutation(trpc.questions.moveCategory.mutationOptions())
  const step = ({ id, name }: Category, by: -1 | 1) => ({
    id: `move-${id}-${by}`,
    'aria-label': `Move ${name} ${by < 0 ? 'up' : 'down'}`,
    onClick() {
      if (isPending) return
      pressed.current = `move-${id}-${by}`
      move({ courseId, categoryId: id, by }, told(`${name} moved.`))
    },
  })
  return (
    <>
      <ul className="mb-8 divide-y divide-line rounded-md border border-line bg-surface">
        {all.map((category) => (
          <li key={category.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
            <div className="min-w-0 flex-1 wrap-anywhere" style={{ paddingInlineStart: `${Math.min(6, category.depth) * 1.25}rem` }}>
              <TextLink to={`/courses/${courseId}/questions?category=${category.id}`} className="font-medium">
                {category.name}
              </TextLink>{' '}
              <span className="text-muted">
                ({category.count}
                <span className="sr-only"> questions</span>)
              </span>{' '}
              {category.id_number && <Badge>{category.id_number}</Badge>}
              {category.info && <span className="block text-sm text-muted">{shorten(category.info, 160)}</span>}
            </div>
            <div className="flex gap-1">
              <Button size="sm" variant="ghost" icon="arrow-up" {...step(category, -1)} />
              <Button size="sm" variant="ghost" icon="arrow-down" {...step(category, 1)} />
              <Button size="sm" variant="ghost" icon="pencil-square" aria-label={`Edit ${category.name}`} onClick={() => edit(category)} />
              {all.length > 1 && <Button size="sm" variant="ghost" icon="trash" aria-label={`Delete ${category.name}`} onClick={() => setDoomed(category)} />}
            </div>
          </li>
        ))}
      </ul>
      <Modal title={`Delete ${doomed?.name}?`} open={doomed !== null} onOpenChange={() => setDoomed(null)}>
        {doomed && <DeleteForm courseId={courseId} category={doomed} others={all.filter((one) => one.id !== doomed.id)} close={() => setDoomed(null)} />}
      </Modal>
    </>
  )
}

/** A category cannot go inside itself or what is below it. In the list that is everything after it that stands further in. */
function possibleParents(all: Category[], category: Category | null): Category[] {
  const from = all.findIndex((one) => one.id === category?.id)
  if (from < 0 || !category) return all
  const length = all.slice(from + 1).findIndex((one) => one.depth <= category.depth)
  return [...all.slice(0, from), ...(length < 0 ? [] : all.slice(from + 1 + length))]
}

/** category: null adds one. */
function CategoryForm({ courseId, category, all, close }: { courseId: number; category: Category | null; all: Category[]; close: () => void }) {
  const form = useForm(categoryInput, trpc.questions.saveCategory.mutationOptions(), {
    values: { parent_id: category?.parent_id ?? null, name: category?.name ?? '', info: category?.info ?? '', id_number: category?.id_number ?? '' },
    input: (values) => ({ courseId, categoryId: category?.id ?? null, ...values }),
    saved: category ? 'Category saved.' : 'Category added.',
    done: close,
  })
  return (
    <Form form={form} className="max-w-2xl space-y-4">
      <Heading className="text-2xl/7">{category ? 'Edit category' : 'Add category'}</Heading>
      <Select label="Parent category" empty="Top" options={categoryOptions(possibleParents(all, category))} {...form.field('parent_id')} />
      <Input label="Name" required maxLength={200} autoFocus={category !== null} {...form.field('name')} />
      <MarkdownField label="Category information" rows={4} maxLength={10_000} {...form.field('info')} />
      <Input label="ID number" maxLength={100} className="max-w-xs" {...form.field('id_number')} />
      <div className="flex gap-2">
        <Submit>{category ? 'Save changes' : 'Add category'}</Submit>
        {category && <Button onClick={close}>Cancel</Button>}
      </div>
    </Form>
  )
}

function DeleteForm({ courseId, category, others, close }: { courseId: number; category: Category; others: Category[]; close: () => void }) {
  const form = useForm(deleteCategoryInput, trpc.questions.deleteCategory.mutationOptions(), {
    values: { target: null as unknown as number },
    input: ({ target }) => ({ courseId, categoryId: category.id, target }),
    saved: 'Category deleted.',
    done: close,
  })
  return (
    <Form form={form} className="space-y-4">
      <p>Its questions, and random questions that draw from it, move to another category. Its subcategories move up one level.</p>
      <Select label="Move questions to" empty="Choose a category" options={categoryOptions(others)} {...form.field('target')} />
      <ModalButtons>
        <ModalClose>
          <Button>Cancel</Button>
        </ModalClose>
        <Submit variant="danger">Move questions and delete</Submit>
      </ModalButtons>
    </Form>
  )
}
