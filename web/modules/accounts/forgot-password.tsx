import { useState } from 'react'
import { forgotPasswordForm } from '../../../shared/accounts.ts'
import { trpc } from '../../app/api.ts'
import { Alert, Form, Input, LoginHeader, Submit, TextLink, useForm } from '../../ui/index.ts'

export default function ForgotPassword() {
  const [sent, setSent] = useState(false)
  const form = useForm(forgotPasswordForm, trpc.accounts.forgotPassword.mutationOptions(), { values: { email: '' }, done: () => setSent(true) })
  return (
    <div className="flex flex-col gap-6">
      <LoginHeader title="Forgot your password?">Enter your email address and we will send you a link to choose a new one.</LoginHeader>
      {/* The same words for every address, so nobody learns who has an account. */}
      {sent && !form.problem && <Alert tone="success">If this address has an account, we have sent a link to it.</Alert>}
      <Form form={form}>
        <Input label="Email address" type="email" required autoFocus autoComplete="username" {...form.field('email')} />
        <Submit className="w-full">Send the link</Submit>
      </Form>
      <TextLink to="/login" className="w-fit text-sm">
        Back to log in
      </TextLink>
    </div>
  )
}
