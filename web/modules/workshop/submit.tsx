import { useMutation, useQuery } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router'
import { workSchema } from '../../../shared/workshop.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Button, Card, ErrorText, FileField, Form, Input, Markdown, MarkdownField, Submit, toast, useForm } from '../../ui/index.ts'
import { useNumber, WorkshopPage } from './parts.tsx'

type Given = Answer['workshop']['submissionForm']

/** Hand in one's own work, or write an example for students to practise on. */
export default function SubmissionPage() {
  const activityId = useNumber('activity')
  const { example: key } = useParams()
  const number = useNumber('example')
  const example = key === undefined ? null : key === 'new' ? key : number
  const given = useQuery(trpc.workshop.submissionForm.queryOptions({ activityId, example }))
  const heading = ({ id }: Given) => `${id === null ? 'Add' : 'Edit'} ${example === null ? 'submission' : 'example submission'}`
  return (
    <WorkshopPage activityId={activityId} query={given} here={heading}>
      {(work) => (
        <Card className="space-y-6">
          <h2 className="text-xl font-bold text-ink">{heading(work)}</h2>
          {work.instructions && <Markdown text={work.instructions} />}
          {/* When what was saved comes back, the files chosen before are old ones. */}
          <WorkForm key={`${example} ${work.files.map((file) => file.id)}`} activityId={activityId} example={example !== null} work={work} />
        </Card>
      )}
    </WorkshopPage>
  )
}

function WorkForm({ activityId, example, work }: { activityId: number; example: boolean; work: Given }) {
  const { id, title, body, files, text_mode, files_mode, max_files, maxMb, canDelete } = work
  const home = `/activities/${activityId}`
  const navigate = useNavigate()
  const values = { title, body, uploads: [] as string[], removed: [] as number[] }
  const saves = {
    own: trpc.workshop.submit.mutationOptions(),
    example: trpc.workshop.saveExample.mutationOptions(),
  }
  const form = useForm(workSchema, (example ? saves.example : saves.own) as typeof saves.example, {
    values,
    input: (values) => ({ activityId, id, ...values }),
    saved: example ? 'Example saved.' : 'Your work was handed in.',
    done: (saved) => navigate(example ? `${home}/workshop/submissions/${saved.id}/assess` : home),
  })
  const remove = useMutation(
    trpc.workshop.deleteSubmission.mutationOptions({
      onSuccess: () => {
        toast(example ? 'Example deleted.' : 'Your work was taken back.', 'success')
        navigate(home)
      },
    }),
  )
  const { removed = [], uploads = [] } = form.values
  const kept = files.filter((file) => !removed.includes(file.id))

  return (
    <Form form={form}>
      <Input label="Title" maxLength={200} required {...form.field('title')} />
      {text_mode !== 'off' && (
        <MarkdownField label={text_mode === 'required' && !example ? 'Your text (required)' : 'Text'} rows={12} maxLength={200_000} {...form.field('body')} />
      )}
      {files_mode !== 'off' && (
        <div className="space-y-4">
          {kept.length > 0 && (
            <ul className="divide-y divide-line rounded-md border border-line" aria-label="Files">
              {kept.map((file) => (
                <li key={file.id} className="flex items-center gap-3 px-4 py-2">
                  <span className="min-w-0 flex-1 truncate">{file.name}</span>
                  <Button size="sm" variant="ghost" aria-label={`Remove ${file.name}`} onClick={() => form.set('removed', [...removed, file.id])}>
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {(kept.length < max_files || uploads.length > 0) && (
            <FileField
              multiple
              max={max_files - kept.length}
              maxMb={maxMb}
              label={files_mode === 'required' && !example ? 'Add files (required)' : 'Add files'}
              description={max_files === 1 ? `1 file, up to ${maxMb} MB.` : `Up to ${max_files} files, ${maxMb} MB each.`}
              {...form.field('uploads')}
            />
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Submit>{example ? 'Save and assess' : 'Save changes'}</Submit>
        <Button to={home}>Cancel</Button>
        {id !== null && canDelete && (
          <Button
            variant="danger"
            className="ms-auto"
            busy={remove.isPending}
            confirm={example ? 'Delete this example and every assessment of it? This cannot be undone.' : 'Delete your submission? This cannot be undone.'}
            onClick={() => remove.mutate({ activityId, id })}
          >
            Delete
          </Button>
        )}
      </div>
      <ErrorText>{remove.error?.message}</ErrorText>
    </Form>
  )
}
