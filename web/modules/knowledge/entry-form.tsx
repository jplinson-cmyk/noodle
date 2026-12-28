import { useMutation, useQuery } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router'
import { entryFields, maxConcept, maxDefinition, maxFiles } from '../../../shared/knowledge.ts'
import { entryUrl } from '../../../shared/knowledge-text.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Button, Checkbox, CheckboxGroup, FieldGroup, FileField, Form, Input, MarkdownField, Submit, Textarea, toast, useForm } from '../../ui/index.ts'
import { act } from './act.ts'

type Data = Answer['knowledge']['glossary']['form']

/** Adding an entry, or changing the one in the address. */
export default function EntryFormPage() {
  const activityId = useNumber('activity')
  const entry = useNumber('entry')
  const id = useParams().entry === undefined ? null : entry
  const query = useQuery(trpc.knowledge.glossary.form.queryOptions({ activityId, id }))
  return (
    <ActivityPage activityId={activityId} query={query} heading={id === null ? 'Add entry' : 'Edit entry'}>
      {(data) => <EntryForm activityId={activityId} id={id} data={data} />}
    </ActivityPage>
  )
}

const empty = { concept: '', definition: '', keywords: '', categories: [] as number[], is_case_sensitive: false, is_whole_word: true, files: [] }

function EntryForm({ activityId, id, data: { entry, categories, startsLinked, maxMb } }: { activityId: number; id: number | null; data: Data }) {
  const navigate = useNavigate()
  const { files, ...values } = entry ?? { ...empty, is_linked: startsLinked }
  const form = useForm(entryFields, trpc.knowledge.glossary.save.mutationOptions(), {
    values: { ...values, uploads: [] },
    input: (values) => ({ activityId, id, ...values }),
    done: (saved) => {
      toast(saved.isApproved ? 'Entry saved.' : 'Entry saved. It appears for everyone when a teacher approves it.', 'success')
      navigate(entryUrl(activityId, saved.id))
    },
  })
  return (
    <Form form={form}>
      <Input label="Concept" required autoFocus maxLength={maxConcept} {...form.field('concept')} />
      <MarkdownField label="Definition" required rows={8} maxLength={maxDefinition} {...form.field('definition')} />
      <Textarea label="Keywords" rows={3} description="Other words for the same thing. Put each one on its own line." {...form.field('keywords')} />
      {categories.length > 0 && <CheckboxGroup label="Categories" options={categories.map(({ id, name }) => ({ value: id, label: name }))} {...form.field('categories')} />}
      {id !== null && files.length > 0 && <Files activityId={activityId} id={id} files={files} />}
      {files.length < maxFiles && <FileField label="Attachments" multiple max={maxFiles - files.length} maxMb={maxMb} {...form.field('uploads')} />}
      <FieldGroup label="Linking">
        <Checkbox label="Link this entry where its words appear in glossaries and lesson pages of this course" {...form.field('is_linked')} />
        <Checkbox label="Capital letters must match" {...form.field('is_case_sensitive')} />
        <Checkbox label="Match whole words only" {...form.field('is_whole_word')} />
      </FieldGroup>
      <div className="flex flex-wrap gap-2">
        <Submit>Save entry</Submit>
        <Button to={id === null ? `/activities/${activityId}` : entryUrl(activityId, id)}>Cancel</Button>
      </div>
    </Form>
  )
}

function Files({ activityId, id, files }: { activityId: number; id: number; files: { id: number; name: string }[] }) {
  const remove = useMutation(trpc.knowledge.glossary.removeFile.mutationOptions(act('File deleted.')))
  return (
    <FieldGroup label="Attached files">
      <ul className="space-y-2">
        {files.map((file) => (
          <li key={file.id} className="flex items-center gap-2">
            <span className="min-w-0 truncate">{file.name}</span>
            <Button
              size="sm"
              variant="ghost"
              icon="trash"
              aria-label={`Delete ${file.name}`}
              confirm="Delete this file?"
              busy={remove.isPending && remove.variables.fileId === file.id}
              onClick={() => remove.mutate({ activityId, id, fileId: file.id })}
            />
          </li>
        ))}
      </ul>
    </FieldGroup>
  )
}
