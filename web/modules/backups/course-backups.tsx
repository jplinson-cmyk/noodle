import { useQuery } from '@tanstack/react-query'
import { backupForm } from '../../../shared/backups.ts'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { Card, Checkbox, EmptyState, Form, Submit, useForm } from '../../ui/index.ts'
import { CoursePage } from '../courses/parts.tsx'
import { BackupTable, whileMaking } from './rows.tsx'

export default function CourseBackups() {
  const courseId = useNumber('course')
  const query = useQuery(trpc.backups.ofCourse.queryOptions({ courseId }, whileMaking))
  return (
    <CoursePage title="Backup" query={query}>
      {({ canTakePeople, canRestore, backups }) => (
        <>
          <NewBackup key={courseId} courseId={courseId} canTakePeople={canTakePeople} />
          <h2 className="mb-3 text-xl/6 font-bold">Backups of this course</h2>
          {backups.length === 0 ? (
            <EmptyState icon="archive-box" title="No backups yet" />
          ) : (
            <BackupTable label="Backups of this course" backups={backups} canRestore={canRestore} />
          )}
        </>
      )}
    </CoursePage>
  )
}

function NewBackup({ courseId, canTakePeople }: { courseId: number; canTakePeople: boolean }) {
  const form = useForm(backupForm, trpc.backups.start.mutationOptions(), {
    values: { files: true, people: false, grades: true },
    input: (values) => ({ courseId, ...values }),
    saved: 'Backup started. It appears in the list when it is ready.',
  })
  return (
    <Card className="mb-6 max-w-3xl">
      <h2 className="mb-2 text-xl/6 font-bold">Make a backup</h2>
      <p className="mb-4 text-muted">One file with the settings, sections, activities, question bank and gradebook setup. Passwords, join keys and badges are not in it.</p>
      <Form form={form} className="space-y-4">
        <Checkbox label="Include files" {...form.field('files')} />
        {canTakePeople && (
          <Checkbox
            label="Include enrolled people and their work"
            description="Names, email addresses, submitted work, posts and marks. Keep such a file safe."
            {...form.field('people')}
          />
        )}
        {canTakePeople && form.values.people && (
          <Checkbox
            label="Include grades"
            description="Marks and feedback from teachers. Without them, work comes back unmarked. Quiz answers and peer reviews keep their own scores."
            {...form.field('grades')}
          />
        )}
        <Submit>Back up now</Submit>
      </Form>
    </Card>
  )
}
