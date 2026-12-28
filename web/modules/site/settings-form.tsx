import { useMutation } from '@tanstack/react-query'
import { upload } from '../../../shared/files.ts'
import { type SettingField, type SettingsPage, schemaOf } from '../../../shared/settings-pages.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import {
  type BoundForm,
  Button,
  Card,
  Checkbox,
  DateTimeField,
  Field,
  FieldGroup,
  FileField,
  Form,
  Input,
  Select,
  StickyFooter,
  Submit,
  Textarea,
  toast,
  useForm,
} from '../../ui/index.ts'

type Data = Answer['site']['settings']
type Link = { label: string; url: string; new_tab: boolean }

const places = ['First', 'Second', 'Third']
const plain = '#0f6cbf'

/** The form of a settings page, or of those of its fields that a search found. */
export function SettingsForm({ page, label, fields, data, found }: { page: string; label: string; fields: SettingsPage['fields']; data: Data; found?: boolean }) {
  const all = Object.entries(fields)
  const noPictures = Object.fromEntries(all.flatMap(([key, { type }]) => (type === 'image' ? [[key, null]] : [])))
  const pictures = Object.fromEntries(Object.keys(noPictures).map((key) => [key, upload.nullable()]))
  const start = ([key, { type }]: [string, SettingField]) => {
    const value = data.values[key]
    return [key, type === 'slots' ? places.map((_, i) => (value as string[])[i] ?? null) : value]
  }
  const form = useForm(schemaOf(fields).extend(pictures), trpc.site.saveSettings.mutationOptions(), {
    values: Object.fromEntries(all.map(start)),
    input: (values) => ({ page, values }),
    saved: 'Settings saved.',
    done: (_, sent) => {
      // A picture is sent once. From now on the page shows the saved one.
      form.reset({ ...sent, ...noPictures })
    },
  })
  return (
    <Form form={form} aria-label={label} className="form-rows">
      <Card className="space-y-6">
        {all.map(([key, field]) => (
          <Setting key={key} name={key} field={field} form={form} data={data} />
        ))}
      </Card>
      {found ? (
        <Submit className="mt-3">Save changes</Submit>
      ) : (
        <StickyFooter>
          <Submit>Save changes</Submit>
        </StickyFooter>
      )}
    </Form>
  )
}

type Props = { name: string; field: SettingField; form: BoundForm; data: Data }

function Setting({ name, field, form, data }: Props) {
  const { type, label, help, options, schema } = field
  const required = ['text', 'email', 'textarea', 'number', 'select'].includes(type) && !schema.safeParse('').success
  const text = {
    label,
    required,
    description: (
      <>
        {help}
        <span className="block">Default: {data.starts[name]}</span>
      </>
    ),
  }
  const bound = { ...text, ...form.field(name) }
  const { value, onChange } = bound

  switch (type) {
    case 'bool':
      return (
        <Field {...text}>
          {(control) => (
            <span className="flex h-10 items-center">
              <input {...control} type="checkbox" className="choice" checked={value ?? false} onChange={(event) => onChange?.(event.target.checked)} />
            </span>
          )}
        </Field>
      )
    case 'textarea':
      return <Textarea rows={6} {...bound} />
    case 'select':
      return <Select selectClass="max-w-md" empty={required ? undefined : 'None'} options={options === 'categories' ? data.categories : options} {...bound} />
    case 'number':
      return <Input type="number" inputMode="numeric" inputClass="max-w-32" {...bound} />
    case 'datetime':
      return <DateTimeField {...bound} />
    case 'colour':
      return (
        <Field {...text} error={bound.error}>
          {(control) => (
            <div className="flex max-w-xs items-center gap-2">
              <input
                type="color"
                aria-label="Pick a colour"
                value={/^#[0-9a-f]{6}$/i.test(value ?? '') ? value : plain}
                onChange={(event) => onChange?.(event.target.value)}
                className="h-10 w-12 shrink-0 cursor-pointer rounded-lg border border-line-strong bg-surface p-1"
              />
              <input
                {...control}
                value={value ?? ''}
                onChange={(event) => onChange?.(event.target.value)}
                placeholder={plain}
                maxLength={7}
                autoComplete="off"
                className="control h-10 px-3"
              />
            </div>
          )}
        </Field>
      )
    case 'image':
      return <Picture name={name} field={field} form={form} data={data} />
    case 'slots':
      return (
        <FieldGroup {...text} error={bound.error}>
          <div className="grid max-w-md gap-2">
            {places.map((place, i) => (
              <Select key={place} label={place} hideLabel empty="None" options={options as Record<string, string>} {...form.field(`${name}.${i}`)} />
            ))}
          </div>
        </FieldGroup>
      )
    case 'menu':
      return (
        <FieldGroup {...text} error={bound.error}>
          <Links name={name} form={form} links={value ?? []} />
        </FieldGroup>
      )
    default:
      return <Input type={type} inputClass="max-w-md" {...bound} />
  }
}

function Picture({ name, field: { label, help }, form, data }: Props) {
  const remove = useMutation(trpc.site.removePicture.mutationOptions({ ...told, onSuccess: () => toast('Picture removed.', 'success') }))
  const now = data.pictures[name]
  return (
    <FieldGroup label={label}>
      {now && (
        <div className="flex flex-wrap items-center gap-4">
          <img src={now} alt={`${label} as it is now`} className="max-h-24 max-w-60 rounded-md border border-line bg-white object-contain p-2" />
          <Button size="sm" confirm="Remove this picture?" busy={remove.isPending} aria-label={`Remove ${label}`} onClick={() => remove.mutate({ key: name })}>
            Remove
          </Button>
        </div>
      )}
      <FileField
        className="max-w-md"
        label={now ? 'Replace it' : 'Choose a picture'}
        description={help}
        maxMb={1}
        accept={name === 'favicon' ? '.png,.ico' : '.png,.jpg,.jpeg'}
        {...form.field(name)}
      />
    </FieldGroup>
  )
}

/** The links of the custom menu. */
function Links({ name, form, links }: { name: string; form: BoundForm; links: Link[] }) {
  const change = (next: Link[]) => form.set(name, next)
  const swap = (one: number, other: number) => change(links.map((link, i) => (i === one ? links[other] : i === other ? links[one] : link) ?? link))
  return (
    <>
      {links.length > 0 && (
        <ul className="grid gap-3">
          {links.map((_, i) => {
            const field = (key: keyof Link) => form.field(`${name}.${i}.${key}`)
            return (
              <li key={i} className="grid gap-3 rounded-md border border-line bg-sunk p-3">
                <div className="grid items-start gap-3 sm:grid-cols-2">
                  <Input label="Text" required maxLength={40} {...field('label')} />
                  <Input label="Address" required placeholder="https://" maxLength={500} {...field('url')} />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Checkbox label="Open in a new tab" {...field('new_tab')} />
                  <div className="flex gap-1">
                    <Button size="sm" variant="ghost" icon="arrow-up" disabled={i === 0} aria-label={`Move link ${i + 1} up`} onClick={() => swap(i, i - 1)} />
                    <Button size="sm" variant="ghost" icon="arrow-down" disabled={i === links.length - 1} aria-label={`Move link ${i + 1} down`} onClick={() => swap(i, i + 1)} />
                    <Button size="sm" variant="ghost" icon="trash" aria-label={`Remove link ${i + 1}`} onClick={() => change(links.filter((_, at) => at !== i))} />
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {links.length < 10 && (
        <Button size="sm" icon="plus" className="self-start" onClick={() => change([...links, { label: '', url: '', new_tab: false }])}>
          Add a link
        </Button>
      )}
    </>
  )
}
