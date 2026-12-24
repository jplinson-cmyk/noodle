import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { countWords, markFields } from '../../../shared/forums.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Avatar, EmptyState, Form, Input, Markdown, Pagination, Select, Submit, Textarea, TextLink, Time, toast, useForm, useList } from '../../ui/index.ts'
import { GroupMenu } from './parts.tsx'

type Data = Answer['forums']['grading']
type Student = Data['students'][number]

export default function GradePeople() {
  const activityId = useNumber('activity')
  const [list, setList] = useList({ page: 1, group: 0 })
  const grading = useQuery(trpc.forums.grading.queryOptions({ activityId, ...list }, { placeholderData: keepPreviousData }))
  return (
    <ActivityPage activityId={activityId} query={grading} heading="Grade people">
      {(data) => (
        <>
          <p className="mb-4 text-muted">One mark for everything a student posted in this forum.</p>
          <GroupMenu menu={data.menu} value={data.group} staff onChange={(group) => setList({ group })} />
          {data.students.length === 0 ? (
            <EmptyState icon="users" title="No students here" />
          ) : (
            <ul className="space-y-4">
              {data.students.map((student) => (
                <li key={student.id} className="grid gap-6 rounded-md border border-line bg-surface p-4 lg:grid-cols-[1fr_20rem]">
                  <Written student={student} />
                  <MarkForm activityId={activityId} student={student} data={data} />
                </li>
              ))}
            </ul>
          )}
          <Pagination page={list.page} perPage={data.perPage} total={data.total} />
        </>
      )}
    </ActivityPage>
  )
}

const Written = ({ student: { name, picture, posts } }: { student: Student }) => (
  <div className="min-w-0">
    <h3 className="flex items-center gap-3 text-xl/6 font-bold text-ink">
      <Avatar name={name} picture={picture} />
      <span className="min-w-0 wrap-anywhere">{name}</span>
    </h3>
    <p className="mt-1 text-muted">{posts.length === 0 ? 'No messages' : countWords(posts.length, 'message')}</p>
    {posts.length > 0 && (
      <details className="mt-3">
        <summary className="cursor-pointer rounded-sm text-accent-content">Read messages</summary>
        <ul className="mt-3 space-y-3">
          {posts.map((post) => (
            <li key={post.id} className="border-s-4 border-line ps-4">
              <p className="text-sm">
                <TextLink to={`/discussions/${post.discussion_id}#post-${post.id}`}>{post.heading}</TextLink> <Time value={post.created_at} className="text-muted" />
              </p>
              <Markdown text={post.body} />
            </li>
          ))}
        </ul>
      </details>
    )}
  </div>
)

function MarkForm({ activityId, student, data: { words, max } }: { activityId: number; student: Student; data: Data }) {
  const form = useForm(markFields, trpc.forums.grade.mutationOptions(), {
    values: { points: student.points, feedback: student.feedback ?? '' },
    input: (values) => ({ ...values, activityId, userId: student.id }),
    done: ({ name }) => toast(`Mark saved for ${name}.`, 'success'),
  })
  return (
    <Form form={form} className="space-y-4">
      {words ? (
        <Select label="Mark" empty="No mark" options={words.map((word, i) => ({ value: i + 1, label: word }))} {...form.field('points')} />
      ) : (
        <Input type="number" step="any" min={0} max={max ?? undefined} label={`Mark out of ${max}`} {...form.field('points')} />
      )}
      <Textarea label="Feedback" rows={3} maxLength={5000} {...form.field('feedback')} />
      <Submit size="sm" variant="default" aria-label={`Save the mark of ${student.name}`} />
    </Form>
  )
}
