import { useQuery } from '@tanstack/react-query'
import { useMemo, useRef } from 'react'
import { useNavigate, useParams } from 'react-router'
import { pictures } from '../../../shared/files.ts'
import { type EntryInput, entrySchema, inputOf, isFile, keyOf, type RecordField } from '../../../shared/records.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, api, trpc } from '../../app/api.ts'
import {
  type Bound,
  type BoundForm,
  Button,
  Card,
  Checkbox,
  CheckboxGroup,
  DateTimeField,
  Field,
  FileField,
  Form,
  Input,
  MarkdownField,
  RadioGroup,
  Select,
  Submit,
  toast,
  useForm,
} from '../../ui/index.ts'

type Data = Answer['records']['form']

/** A new entry, or the one in the address. */
export default function EntryFormPage() {
  const activityId = useNumber('activity')
  const inAddress = useNumber('entry')
  const id = useParams().entry === undefined ? null : inAddress
  const form = useQuery(trpc.records.form.queryOptions({ activityId, id }))
  return (
    <ActivityPage activityId={activityId} query={form} heading={id === null ? 'Add entry' : 'Edit entry'}>
      {(data) => <EntryForm key={id} activityId={activityId} data={data} />}
    </ActivityPage>
  )
}

function valuesOf({ fields, entry }: Data): EntryInput {
  const of = <Value,>(some: RecordField[], value: (field: RecordField) => Value) => Object.fromEntries(some.map((field) => [keyOf(field), value(field)]))
  return {
    group: entry?.group ?? null,
    values: of(
      fields.filter((field) => !isFile(field)),
      (field) => inputOf(field, entry?.answers[keyOf(field)]),
    ),
    files: of(fields.filter(isFile), () => ({ upload: null, remove: false })),
  }
}

function EntryForm({ activityId, data }: { activityId: number; data: Data }) {
  const { fields, staff, groups, entry } = data
  const navigate = useNavigate()
  const another = useRef(false)
  const top = useRef<HTMLDivElement>(null)
  const at = `/activities/${activityId}/database/entries`
  const schema = useMemo(() => entrySchema(fields, Object.keys(entry?.files ?? {})), [fields, entry])

  const form = useForm(schema, trpc.records.save.mutationOptions(), {
    values: valuesOf(data),
    input: (entryInput) => ({ activityId, id: entry?.id ?? null, entry: entryInput }),
    async done({ id, isApproved }) {
      toast(isApproved ? 'Entry saved.' : 'Entry saved. Others see it once a teacher approves it.', 'success')
      // This entry may have been the last one that a student can add.
      if (!another.current || !(await api.records.form.query({ activityId, id: null }).catch(() => null))) return navigate(`${at}/${id}`)
      form.reset()
      top.current?.scrollIntoView()
      top.current?.focus({ preventScroll: true })
    },
  })

  return (
    <div ref={top} tabIndex={-1} className="scroll-mt-20 outline-none">
      <Form form={form}>
        <Card className="space-y-6">
          {(groups.length > 1 || (staff && groups.length > 0)) && (
            <Select
              label="Group"
              selectClass="max-w-md"
              empty={staff ? 'Everyone' : 'Choose…'}
              required={!staff}
              options={groups.map(({ id, name }) => ({ value: id, label: name }))}
              {...form.field('group')}
            />
          )}
          {fields.map((field) => (
            <AnswerInput key={field.id} field={field} form={form} fileName={entry?.files[keyOf(field)]?.name} />
          ))}
        </Card>
        <div className="flex flex-wrap gap-2">
          <Submit onClick={() => (another.current = false)}>Save</Submit>
          {!entry && (
            <Submit variant="default" onClick={() => (another.current = true)}>
              Save and add another
            </Submit>
          )}
          <Button to={entry ? `${at}/${entry.id}` : `/activities/${activityId}`}>Cancel</Button>
        </div>
      </Form>
    </div>
  )
}

/** One question of the form. fileName: the file that is there already. */
function AnswerInput({ field, form, fileName }: { field: RecordField; form: BoundForm; fileName?: string }) {
  const { type, name, description, is_required: required } = field
  const key = keyOf(field)
  if (isFile(field)) {
    return (
      <div className="space-y-2">
        <FileField
          label={name}
          required={required && !fileName}
          description={description ?? undefined}
          accept={type === 'picture' ? pictures.map((ending) => `.${ending}`).join() : undefined}
          {...form.field(`files.${key}.upload`)}
        />
        {fileName && <p className="text-sm wrap-anywhere">Now: {fileName}. A new file replaces it.</p>}
        {fileName && !required && <Checkbox label={`Remove ${fileName}`} {...form.field(`files.${key}.remove`)} />}
      </div>
    )
  }

  const text = { label: name, description, required, ...form.field(`values.${key}`) }
  const choices = (field.choices ?? []).map((one) => ({ value: one, label: one }))
  if (type === 'textarea') return <MarkdownField rows={6} maxLength={20_000} {...text} />
  if (type === 'menu') return <Select empty="Choose…" options={choices} selectClass="max-w-md" {...text} />
  if (type === 'radio') return <RadioGroup options={required ? choices : [{ value: '', label: 'No answer' }, ...choices]} {...text} />
  if (type === 'checkbox') return <CheckboxGroup options={choices} {...text} />
  if (type === 'multiselect') return <SeveralField choices={field.choices ?? []} {...text} />
  if (type === 'date') return <DateTimeField date {...text} />
  if (type === 'number') {
    // Not type="number": such a box hands over words as nothing, and the mistake would vanish without a message.
    return <Input inputMode="decimal" inputClass="max-w-48" {...text} />
  }
  if (type === 'url') return <Input type="url" placeholder="https://" {...text} />
  if (type === 'location') return <Input placeholder="51.5074, -0.1278" inputClass="max-w-md" {...text} />
  return <Input maxLength={1000} {...text} />
}

type Several = { label: string; description: string | null; required: boolean; choices: string[] } & Bound<string[]>

const SeveralField = ({ label, description, required, choices, name, value = [], onChange, error }: Several) => (
  <Field label={label} description={`${description ?? ''} Hold Ctrl, or Cmd on a Mac, to pick several.`.trim()} required={required} error={error}>
    {(control) => (
      <select
        {...control}
        multiple
        name={name}
        size={Math.min(8, Math.max(3, choices.length))}
        value={value}
        onChange={(event) => onChange?.([...event.target.selectedOptions].map((option) => option.value))}
        className="w-full max-w-md rounded-lg border border-line-strong bg-surface px-2 py-1 text-ink"
      >
        {choices.map((choice) => (
          <option key={choice}>{choice}</option>
        ))}
      </select>
    )}
  </Field>
)
