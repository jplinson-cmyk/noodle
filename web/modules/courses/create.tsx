import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { courseForm } from '../../../shared/courses.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Button, EmptyState, Form, Load, PageHeader, StickyFooter, Submit, useForm, useList } from '../../ui/index.ts'
import { CourseFields } from './fields.tsx'

export default function CreateCourse() {
  // "Add a course" in a category brings its number along.
  const [{ category }] = useList({ category: 0 })
  const start = useQuery(trpc.courses.newForm.queryOptions({ category: category || null }))
  return (
    <Load query={start} whole>
      {(start) => (
        <>
          <PageHeader title="Add a new course" breadcrumbs={[{ label: 'Courses', to: '/courses' }, { label: 'Add a new course' }]} />
          {start.categories.length === 0 ? (
            <EmptyState
              icon="folder"
              title="Add a category first"
              actions={
                <Button variant="primary" to="/admin/categories">
                  Go to categories
                </Button>
              }
            >
              Every course belongs to a category, and there are none yet.
            </EmptyState>
          ) : (
            <NewCourse {...start} />
          )}
        </>
      )}
    </Load>
  )
}

function NewCourse({ values, categories, siteMb }: Answer['courses']['newForm']) {
  const navigate = useNavigate()
  const form = useForm(courseForm, trpc.courses.create.mutationOptions(), { values, done: ({ id }) => navigate(`/courses/${id}/participants`) })
  return (
    <Form form={form} className="">
      <CourseFields form={form} categories={categories} siteMb={siteMb} />
      <StickyFooter>
        <div className="flex flex-wrap gap-2">
          <Submit>Create course</Submit>
          <Button to="/courses">Cancel</Button>
        </div>
      </StickyFooter>
    </Form>
  )
}
