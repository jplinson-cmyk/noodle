import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { categoryFields, maxCategory } from '../../../shared/knowledge.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { Button, Card, EmptyState, Form, Input, Submit, Table, useForm } from '../../ui/index.ts'
import { act } from './act.ts'

/** The categories of a glossary, for teachers. */
export default function CategoriesPage() {
  const activityId = useNumber('activity')
  const query = useQuery(trpc.knowledge.glossary.categories.queryOptions({ activityId }))
  const [editing, setEditing] = useState<number | null>(null)
  const remove = useMutation(trpc.knowledge.glossary.removeCategory.mutationOptions(act('Category deleted.')))
  return (
    <ActivityPage activityId={activityId} query={query} heading="Categories">
      {(categories) => (
        <div className="space-y-6">
          <NameForm activityId={activityId} />
          {categories.length === 0 ? (
            <Card>
              <EmptyState icon="tag" title="No categories yet" />
            </Card>
          ) : (
            <Table
              label="Categories"
              head={
                <>
                  <th scope="col">Name</th>
                  <th scope="col">Entries</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </>
              }
            >
              {categories.map((category) =>
                category.id === editing ? (
                  <tr key={category.id}>
                    <td colSpan={3}>
                      <NameForm activityId={activityId} category={category} onDone={() => setEditing(null)} />
                    </td>
                  </tr>
                ) : (
                  <tr key={category.id}>
                    <th scope="row" className="wrap-anywhere">
                      {category.name}
                    </th>
                    <td>{category.entries}</td>
                    <td>
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="ghost" icon="pencil" aria-label={`Rename ${category.name}`} onClick={() => setEditing(category.id)} />
                        <Button
                          size="sm"
                          variant="ghost"
                          icon="trash"
                          aria-label={`Delete ${category.name}`}
                          confirm="Delete this category? Its entries stay in the glossary."
                          busy={remove.isPending && remove.variables.id === category.id}
                          onClick={() => remove.mutate({ activityId, id: category.id })}
                        />
                      </div>
                    </td>
                  </tr>
                ),
              )}
            </Table>
          )}
        </div>
      )}
    </ActivityPage>
  )
}

/** A new category, or another name for this one. */
function NameForm({ activityId, category, onDone }: { activityId: number; category?: { id: number; name: string }; onDone?: () => void }) {
  const form = useForm(categoryFields, trpc.knowledge.glossary.saveCategory.mutationOptions(), {
    values: { name: category?.name ?? '' },
    input: (values) => ({ activityId, id: category?.id ?? null, ...values }),
    saved: category ? 'Category renamed.' : 'Category added.',
    done: onDone ?? (() => form.reset()),
  })
  return (
    <Form form={form} className="flex flex-wrap items-end gap-2">
      <Input label={category ? 'Name' : 'New category'} className="w-full max-w-sm" maxLength={maxCategory} autoFocus={category !== undefined} {...form.field('name')} />
      <Submit>{category ? 'Save' : 'Add category'}</Submit>
      {category && <Button onClick={onDone}>Cancel</Button>}
    </Form>
  )
}
