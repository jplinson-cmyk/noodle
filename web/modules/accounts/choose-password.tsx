import { useMutation, useQuery } from '@tanstack/react-query'
import { Navigate } from 'react-router'
import { changePasswordForm, type PasswordRules } from '../../../shared/accounts.ts'
import { trpc } from '../../app/api.ts'
import { failure } from '../../app/failure.ts'
import { startAnew, useArrivalPage } from '../../app/start.ts'
import { Button, Card, ErrorText, Form, Input, Load, PageHeader, Submit, useForm } from '../../ui/index.ts'
import { NewPassword } from './parts.tsx'

/** Where somebody goes when an administrator asked for a new password. */
export default function ChoosePassword() {
  return (
    <div className="max-w-xl">
      <PageHeader title="Choose a new password">An administrator asked for a new password for your account. After that you can go on.</PageHeader>
      <Load whole query={useQuery(trpc.accounts.choosePasswordPage.queryOptions())}>
        {({ asked, byLink, email, rules }) => (asked ? <Card>{byLink ? <ByLink email={email} /> : <ByHand rules={rules} />}</Card> : <Navigate to="/settings/security" replace />)}
      </Load>
    </div>
  )
}

function ByLink({ email }: { email: string }) {
  const send = useMutation(trpc.accounts.sendMyPasswordLink.mutationOptions({ onSuccess: () => startAnew('/login?done=link') }))
  return (
    <>
      <p className="mb-6">We send a link to {email}, so nobody else can choose your new password. You are logged out until you have used it.</p>
      <Button variant="primary" busy={send.isPending} onClick={() => send.mutate()}>
        Send me the link
      </Button>
      <ErrorText className="mt-2">{send.error && failure(send.error).message}</ErrorText>
    </>
  )
}

function ByHand({ rules }: { rules: PasswordRules }) {
  const arrival = useArrivalPage()
  const form = useForm(changePasswordForm, trpc.accounts.choosePassword.mutationOptions(), {
    values: { current_password: '', password: '', password_confirmation: '' },
    done: () => startAnew(arrival),
  })
  return (
    <Form form={form}>
      <Input label="Current password" type="password" required autoComplete="current-password" {...form.field('current_password')} />
      <NewPassword form={form} rules={rules} label="New password" again="Confirm new password" />
      <div>
        <Submit>Save new password</Submit>
      </div>
    </Form>
  )
}
