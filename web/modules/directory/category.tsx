import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { categoryForm } from '../../../shared/directory.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Button, Card, Form, Input, Load, MarkdownField, PageHeader, Select, Submit, useForm } from '../../ui/index.ts'
import { crumbs } from './parts.tsx'

/** A new category, or one that is there. */
export default function Category() {
  const id = useNumber('category')
  const categoryId = useParams().category === undefined ? null : id
  const data = useQuery(trpc.directory.categories.form.queryOptions({ categoryId }))
  return (
    <Load query={data} whole>
      {(data) => <CategoryForm key={categoryId} categoryId={categoryId} {...data} />}
    </Load>
  )
}

function CategoryForm({ categoryId, parents, values }: { categoryId: number | null } & Answer['directory']['categories']['form']) {
  const navigate = useNavigate()
  const parent = Number(useSearchParams()[0].get('parent'))
  const preset = parents.some((one) => one.value === parent) ? parent : null
  const form = useForm(categoryForm, trpc.directory.categories.save.mutationOptions(), {
    values: values ?? { parent_id: preset, name: '', idnumber: '', description: '' },
    input: (form) => ({ categoryId, form }),
    saved: categoryId ? 'Category saved.' : 'Category added.',
    done: ({ id }) => navigate(`/admin/courses?category=${id}`),
  })
  const heading = categoryId ? 'Edit category' : 'Add a category'
  return (
    <>
      <PageHeader title={heading} breadcrumbs={crumbs('Courses', { label: 'Manage courses and categories', to: '/admin/courses' }, { label: values?.name ?? heading })} />
      <Card>
        <Form form={form}>
          <Select label="Parent category" empty="Top" options={parents} {...form.field('parent_id')} />
          <Input label="Category name" required maxLength={150} {...form.field('name')} />
          <Input
            label="Category ID number"
            description="Optional. A code your own systems use. Students do not see it."
            maxLength={100}
            inputClass="max-w-60"
            {...form.field('idnumber')}
          />
          <MarkdownField label="Description" maxLength={20_000} {...form.field('description')} />
          <div className="flex gap-2">
            <Submit>{categoryId ? 'Save changes' : 'Create category'}</Submit>
            <Button to="/admin/courses">Cancel</Button>
          </div>
        </Form>
      </Card>
    </>
  )
}
