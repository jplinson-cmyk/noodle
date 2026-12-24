import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Navigate, useLocation } from 'react-router'
import { codeForm } from '../../../shared/accounts.ts'
import { trpc } from '../../app/api.ts'
import { startAnew, useArrivalPage } from '../../app/start.ts'
import { Form, Input, LinkButton, LoginHeader, Submit, TextLink, useForm } from '../../ui/index.ts'

/** The second step of logging in. One field at a time: the app's code, or a recovery code. */
export default function Code() {
  const arrival = useArrivalPage()
  const { search } = useLocation()
  const [recovery, setRecovery] = useState(false)
  const { data } = useQuery(trpc.accounts.logInPage.queryOptions())
  const form = useForm(codeForm, trpc.accounts.logInWithCode.mutationOptions(), { values: { code: '', recovery_code: '' }, done: () => startAnew(arrival) })
  if (data && !data.waitsForCode && !form.busy && !form.problem) return <Navigate to={`/login${search}`} replace />
  return (
    <div className="flex flex-col gap-6">
      <LoginHeader title="Two-step sign-in">Your password is right. One more step.</LoginHeader>
      <Form form={form} key={String(recovery)}>
        {recovery ? (
          <Input
            label="Recovery code"
            description="One of the codes you saved when you set this up. Each works once."
            autoComplete="off"
            required
            autoFocus
            {...form.field('recovery_code')}
          />
        ) : (
          <Input label="Code from your authenticator app" inputMode="numeric" autoComplete="one-time-code" maxLength={20} required autoFocus {...form.field('code')} />
        )}
        <Submit className="w-full">Continue</Submit>
      </Form>
      <LinkButton
        className="w-fit"
        onClick={() => {
          form.reset()
          setRecovery(!recovery)
        }}
      >
        {recovery ? 'Use the app instead' : 'I do not have my phone'}
      </LinkButton>
      <TextLink to={`/login${search}`} className="w-fit">
        Back to log in
      </TextLink>
    </div>
  )
}
