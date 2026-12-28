import { useQuery } from '@tanstack/react-query'
import { containers, toolForm, versions } from '../../../shared/lti.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Button, Card, Checkbox, FieldGroup, Form, Heading, Input, Load, Select, Submit, Textarea, useForm } from '../../ui/index.ts'

type Props = { courseId: number | null; toolId: number | null; close: () => void }

/** A panel above the list. toolId null: a new tool. */
export function ToolForm(props: Props) {
  const { courseId, toolId } = props
  // Asked once: news from the server must not write over what somebody is typing.
  const tool = useQuery(trpc.lti.tool.queryOptions({ courseId, toolId }, { staleTime: 'static', gcTime: 0 }))
  const title = toolId === null ? 'Add tool' : 'Edit tool'
  return (
    <Card role="region" aria-label={title} className="mb-6 space-y-6">
      <Heading>{title}</Heading>
      <Load query={tool}>{(data) => <Fields {...props} {...data} />}</Load>
    </Card>
  )
}

function Fields({ courseId, toolId, close, form: values, hasSecret, maySharePeople }: Props & Answer['lti']['tool']) {
  const form = useForm(toolForm, trpc.lti.saveTool.mutationOptions(), {
    values,
    input: (form) => ({ courseId, toolId, form }),
    saved: 'Tool saved.',
    done: close,
  })
  const { version, accepts_grades } = form.values
  return (
    <Form form={form}>
      <Input label="Name" maxLength={200} required autoFocus {...form.field('name')} />
      <Textarea label="Description" rows={2} {...form.field('description')} />
      <Input type="url" label="Tool address" placeholder="https://" maxLength={2048} required {...form.field('url')} />
      <Select label="LTI version" selectClass="max-w-md" options={versions} {...form.field('version')} />
      {version === '1.1' ? (
        <>
          <Input label="Key" autoComplete="off" maxLength={200} required {...form.field('consumer_key')} />
          <Input
            type="password"
            label="Secret"
            autoComplete="new-password"
            maxLength={500}
            required={!hasSecret}
            description={hasSecret && 'A secret is saved. Leave this blank to keep it.'}
            {...form.field('secret')}
          />
        </>
      ) : (
        <>
          <Input type="url" label="Login address" description="Where the tool starts the log in." placeholder="https://" maxLength={2048} required {...form.field('login_url')} />
          <Textarea label="Redirect addresses" rows={2} description="One on each line, exactly as the tool gives them." required {...form.field('redirects')} />
        </>
      )}
      <Textarea label="Custom values" rows={2} description="One on each line, like chapter=3." {...form.field('custom_params')} />
      <Select label="Open the tool" selectClass="max-w-md" options={containers} {...form.field('container')} />
      <FieldGroup label="What the tool receives">
        {maySharePeople ? (
          <>
            <Checkbox label="The name of the person" {...form.field('shares_name')} />
            <Checkbox label="The e-mail address of the person" {...form.field('shares_email')} />
          </>
        ) : (
          <p className="text-sm text-muted">
            {values.shares_name || values.shares_email
              ? 'An administrator lets this tool receive names or e-mail addresses. That stops when you change its addresses or key.'
              : 'No names or e-mail addresses. Only an administrator can switch that on for a tool.'}
          </p>
        )}
        <Checkbox label="The tool can send grades back" {...form.field('accepts_grades')} />
      </FieldGroup>
      {version === '1.3' && accepts_grades && (
        <Textarea
          label="Public key of the tool"
          description="The tool signs its grades, and this key checks them. Paste the whole text, from BEGIN to END."
          placeholder="-----BEGIN PUBLIC KEY-----"
          spellCheck={false}
          required
          {...form.field('public_key')}
        />
      )}
      <Checkbox label="Can be used" {...form.field('is_enabled')} />
      <div className="flex flex-wrap gap-2">
        <Submit>Save tool</Submit>
        <Button onClick={close}>Cancel</Button>
      </div>
    </Form>
  )
}
