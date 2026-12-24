import { useQuery } from '@tanstack/react-query'
import type { Answers, PasswordRules, ProfileField } from '../../../shared/accounts.ts'
import { signUpForm } from '../../../shared/accounts.ts'
import { trpc } from '../../app/api.ts'
import { startAnew, useSite } from '../../app/start.ts'
import { Form, Input, Load, LoginHeader, Markdown, Submit, TextLink, useForm } from '../../ui/index.ts'
import { ExtraFields, NewPassword } from './parts.tsx'

export default function SignUp() {
  return (
    <Load whole query={useQuery(trpc.accounts.signUpPage.queryOptions())}>
      {(page) => <SignUpForm {...page} />}
    </Load>
  )
}

function SignUpForm({ notice, rules, fields, custom }: { notice: string | null; rules: PasswordRules; fields: ProfileField[]; custom: Answers }) {
  const form = useForm(signUpForm, trpc.accounts.signUp.mutationOptions(), {
    values: { name: '', email: '', password: '', password_confirmation: '', custom },
    done: () => startAnew('/email/verify'),
  })
  return (
    <div className="flex flex-col gap-6">
      <LoginHeader title="Create an account">We will email you a link to confirm your address.</LoginHeader>
      {notice && <Markdown text={notice} />}
      <Form form={form}>
        <Input label="Full name" required autoFocus autoComplete="name" {...form.field('name')} />
        <Input label="Email address" type="email" required autoComplete="username" {...form.field('email')} />
        <NewPassword form={form} rules={rules} />
        <ExtraFields form={form} fields={fields} />
        <PoliciesToRead />
        <Submit className="w-full">Create account</Submit>
      </Form>
      <p className="text-sm text-muted">
        Already have an account? <TextLink to="/login">Log in</TextLink>
      </p>
    </div>
  )
}

function PoliciesToRead() {
  const { hasPolicies } = useSite()
  const { data } = useQuery(trpc.accounts.policies.queryOptions(undefined, { enabled: hasPolicies }))
  if (!data?.length) return null
  return (
    <div className="text-sm text-muted">
      <p>Read these before you make an account:</p>
      <ul className="mt-1 flex flex-col gap-1">
        {data.map((policy) => (
          <li key={policy.id}>
            <TextLink to={`/policies/${policy.id}`} newTab className="underline">
              {policy.title}
            </TextLink>
          </li>
        ))}
      </ul>
    </div>
  )
}
