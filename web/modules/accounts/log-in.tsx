import { startAuthentication } from '@simplewebauthn/browser'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useLocation, useNavigate } from 'react-router'
import { logInForm } from '../../../shared/accounts.ts'
import { api, trpc } from '../../app/api.ts'
import { failure } from '../../app/failure.ts'
import { startAnew, useArrivalPage, useSite } from '../../app/start.ts'
import { Alert, Button, Checkbox, Form, Heading, Input, LoginHeader, Markdown, Submit, TextLink, useForm } from '../../ui/index.ts'
import { hasPasskeys } from './parts.tsx'

/** Set by the server, so this page can say why somebody is here. */
const hint = () => /(?:^|; )noodle_signed_in=(\w+)/.exec(document.cookie)?.[1]

const before: Record<string, string> = {
  reset: 'Your password has been reset.',
  link: 'We sent a link to your email address. Open it to choose your new password.',
  invited: 'Your password is set. Log in with it.',
}

export default function LogIn() {
  const { name, registrationOpen } = useSite()
  const { search } = useLocation()
  const navigate = useNavigate()
  const arrival = useArrivalPage()
  const { data } = useQuery(trpc.accounts.logInPage.queryOptions())
  const form = useForm(logInForm, trpc.accounts.logIn.mutationOptions(), {
    values: { email: '', password: '', remember: false },
    done: ({ next }) => (next === 'code' ? navigate(`/two-factor-challenge${search}`) : startAnew(arrival)),
  })
  const passkey = useMutation({
    mutationFn: async () => {
      const optionsJSON = await api.accounts.passkeyOptions.mutate()
      const response = await startAuthentication({ optionsJSON }).catch(() => null)
      // Null: they closed the window of the browser, and know that.
      if (response) await api.accounts.logInWithPasskey.mutate({ response, remember: form.values.remember ?? false })
      return response !== null
    },
    onSuccess: (isIn) => {
      if (isIn) startAnew(arrival)
    },
  })

  const said = before[new URLSearchParams(search).get('done') ?? '']
  const wrong = Object.keys(form.errors).length > 0 || form.problem !== null
  return (
    <div className="flex flex-col gap-6">
      <LoginHeader title={`Log in to ${name}`} tabTitle="Log in" />
      {said && !wrong && <Alert tone="success">{said}</Alert>}
      {passkey.error && (
        <Alert tone="danger" role="alert">
          {Object.values(failure(passkey.error).fields)[0] ?? failure(passkey.error).message}
        </Alert>
      )}
      {!said && !wrong && !passkey.error && hint() === '1' && <Alert tone="neutral">Your session has ended. Log in again to carry on.</Alert>}
      {!said && !wrong && !passkey.error && hint() === 'suspended' && <Alert tone="danger">This account is suspended.</Alert>}
      {data?.instructions && <Markdown text={data.instructions} />}

      <Form form={form}>
        {/* What the server says stands above both fields, so it never tells which of the two was wrong. */}
        <Input
          label="Email address"
          type="email"
          icon="envelope"
          required
          autoFocus
          autoComplete="username webauthn"
          {...form.field('email')}
          error={form.values.email ? undefined : form.errors.email}
        />
        <Input
          label="Password"
          type="password"
          icon="lock-closed"
          required
          autoComplete="current-password"
          {...form.field('password')}
          error={form.values.password ? undefined : form.errors.password}
        />
        <Checkbox label="Keep me logged in on this device" {...form.field('remember')} />
        <Submit className="w-full">Log in</Submit>
        {hasPasskeys && (
          <Button icon="finger-print" className="w-full" busy={passkey.isPending} onClick={() => passkey.mutate()}>
            Log in with a passkey
          </Button>
        )}
      </Form>

      <TextLink to="/forgot-password" className="w-fit">
        Forgot your password?
      </TextLink>

      {registrationOpen && (
        <div className="border-t border-line pt-6">
          <Heading>Is this your first time here?</Heading>
          <Button to={`/register${search}`} className="mt-3 w-full">
            Create an account
          </Button>
        </div>
      )}
    </div>
  )
}
