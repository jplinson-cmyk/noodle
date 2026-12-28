import { downloads, installForm } from '../../../shared/addons.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { type BoundForm, Button, FileField, Form, Input, Submit, TextLink, useForm } from '../../ui/index.ts'

export type Changed = Answer['addons']['change']

export const DownloadsLink = () => (
  <TextLink href={downloads} target="_blank">
    Open the downloads of Noodle (new tab)
  </TextLink>
)

export const Password = ({ form }: { form: BoundForm }) => (
  <Input label="Your password" type="password" required autoComplete="current-password" className="max-w-xs" {...form.field('password')} />
)

export const Cancel = () => <Button to="/admin/addons">Cancel</Button>

/** The same form for a new one and for a newer version of one that is here. */
export function InstallForm({
  label,
  description,
  button,
  cancel,
  done,
}: {
  label: string
  description: string
  button: string
  cancel?: boolean
  done: (changed: Changed) => void
}) {
  const form = useForm(installForm, trpc.addons.install.mutationOptions(), { values: { file: null, password: '' }, done })
  return (
    <Form form={form}>
      <FileField label={label} description={description} accept=".zip" maxMb={5} required {...form.field('file')} />
      <Password form={form} />
      <div className="flex flex-wrap gap-3">
        <Submit>{button}</Submit>
        {cancel && <Cancel />}
      </div>
    </Form>
  )
}
