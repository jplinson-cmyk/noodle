import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { type ChapterForm as Chapter, chapterForm } from '../../../shared/resources.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, api, trpc } from '../../app/api.ts'
import { Button, Card, Checkbox, Form, Input, MarkdownField, Submit, useForm } from '../../ui/index.ts'
import { ImageFields } from './image-fields.tsx'

/** Adds a chapter (?after=12), or changes the one in the address. */
export default function ChapterForm() {
  const activityId = useNumber('activity')
  const inAddress = useNumber('chapter')
  const isNew = useParams().chapter === undefined
  const after = useSearchParams()[0].get('after')
  const at = { activityId, chapterId: isNew ? null : inAddress, after: isNew && after !== null ? Number(after) || 0 : null }
  // Asked once: news from the server must not write over what somebody is typing.
  const query = useQuery(trpc.resources.chapter.queryOptions(at, { staleTime: 'static', gcTime: 0 }))
  return (
    <ActivityPage activityId={activityId} query={query} heading={isNew ? 'Add chapter' : 'Edit chapter'}>
      {(start) => <Editor {...at} start={start} />}
    </ActivityPage>
  )
}

type At = { activityId: number; chapterId: number | null; after: number | null }

function Editor({ activityId, chapterId, after, start }: At & { start: Answer['resources']['chapter'] }) {
  const navigate = useNavigate()
  const save = (form: Chapter) =>
    chapterId === null ? api.resources.addChapter.mutate({ activityId, after, form }) : api.resources.changeChapter.mutate({ activityId, chapterId, form })
  const back = `/activities/${activityId}`
  const form = useForm(chapterForm, { mutationFn: save }, { values: start.values, done: (id) => navigate(`${back}?chapter=${id}`) })
  return (
    <Form form={form}>
      <Card className="space-y-6">
        <Input label="Chapter title" required autoFocus maxLength={255} {...form.field('title')} />
        {start.mustBeMain ? (
          <p className="text-sm text-muted">The first chapter of a book cannot be a subchapter.</p>
        ) : (
          <Checkbox label="Subchapter" {...form.field('is_subchapter')} />
        )}
        <MarkdownField label="Content" rows={16} maxLength={200_000} {...form.field('body')} />
        <ImageFields form={form} />
      </Card>
      <div className="flex flex-wrap gap-2">
        <Submit>Save changes</Submit>
        <Button to={chapterId === null ? back : `${back}?chapter=${chapterId}`}>Cancel</Button>
      </div>
    </Form>
  )
}
