import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { acceptInvitationForm, type PasswordRules } from '../../../shared/accounts.ts'
import { trpc } from '../../app/api.ts'
import { Button, Form, Load, LoginHeader, Submit, useForm } from '../../ui/index.ts'
import { NewPassword } from './parts.tsx'

type Link = { user: string; key: string; expires: string; signature: string }

export default function Invitation() {
  const { user = '', key = '' } = useParams()
  const [params] = useSearchParams()
  const link = { user, key, expires: params.get('expires') ?? '', signature: params.get('signature') ?? '' }
  // Not asked again: once the password is set the link is used up, and the page would say so before it is left.
  const page = useQuery(trpc.accounts.invitation.queryOptions(link, { staleTime: Number.POSITIVE_INFINITY, enabled: (query) => query.state.data === undefined }))
  return (
    <Load whole query={page}>
      {(invited) =>
        invited ? (
          <Choose link={link} invited={invited} />
        ) : (
          <div className="flex flex-col gap-6">
            <LoginHeader title="This invitation no longer works">
              It may be too old, already used or replaced by a newer one. Ask your administrator to send a new invitation.
            </LoginHeader>
            <Button to="/login" className="w-full">
              Go to log in
            </Button>
          </div>
        )
      }
    </Load>
  )
}

function Choose({ link, invited }: { link: Link; invited: { name: string; email: string; rules: PasswordRules } }) {
  const navigate = useNavigate()
  const form = useForm(acceptInvitationForm, trpc.accounts.acceptInvitation.mutationOptions(), {
    values: { ...link, password: '', password_confirmation: '' },
    done: () => navigate('/login?done=invited', { replace: true }),
  })
  return (
    <div className="flex flex-col gap-6">
      <LoginHeader title={`Welcome, ${invited.name}`} tabTitle="Choose a password">
        Choose a password for {invited.email}.
      </LoginHeader>
      <Form form={form}>
        {/* Tells a password manager whose password this is. */}
        <input type="hidden" name="username" value={invited.email} autoComplete="username" />
        <NewPassword form={form} rules={invited.rules} again="Password again" />
        <Submit className="w-full">Set password</Submit>
      </Form>
    </div>
  )
}
