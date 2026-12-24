import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { resetPasswordForm } from '../../../shared/accounts.ts'
import { trpc } from '../../app/api.ts'
import { Form, Input, LoginHeader, Submit, useForm } from '../../ui/index.ts'
import { NewPassword } from './parts.tsx'

export default function ResetPassword() {
  const { token = '' } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const rules = useQuery(trpc.accounts.passwordRules.queryOptions()).data
  const form = useForm(resetPasswordForm, trpc.accounts.resetPassword.mutationOptions(), {
    values: { token, email: params.get('email') ?? '', password: '', password_confirmation: '' },
    done: () => navigate('/login?done=reset', { replace: true }),
  })
  return (
    <div className="flex flex-col gap-6">
      <LoginHeader title="Choose a new password">You will use it the next time you log in.</LoginHeader>
      <Form form={form}>
        <Input label="Email address" type="email" required autoComplete="username" {...form.field('email')} />
        <NewPassword form={form} rules={rules} label="New password" again="Confirm new password" />
        <Submit className="w-full">Save new password</Submit>
      </Form>
    </div>
  )
}
