import { startRegistration } from '@simplewebauthn/browser'
import { useMutation, useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { changePasswordForm, passkeyForm } from '../../../shared/accounts.ts'
import { type Answer, api, trpc } from '../../app/api.ts'
import { failure } from '../../app/failure.ts'
import { Button, Form, Heading, Input, Load, Submit, Time, toast, useForm } from '../../ui/index.ts'
import { ConfirmPassword, hasPasskeys, NewPassword, SettingsPage } from './parts.tsx'

export default function Security() {
  const rules = useQuery(trpc.accounts.passwordRules.queryOptions()).data
  const form = useForm(changePasswordForm, trpc.accounts.changePassword.mutationOptions(), {
    values: { current_password: '', password: '', password_confirmation: '' },
    saved: 'Password changed.',
    done() {
      form.reset()
    },
  })
  return (
    <SettingsPage title="Change your password" text="Use a long password that you do not use anywhere else.">
      <Form form={form}>
        <Input label="Current password" type="password" required autoComplete="current-password" {...form.field('current_password')} />
        <NewPassword form={form} rules={rules} label="New password" again="Confirm new password" />
        <div>
          <Submit>Save new password</Submit>
        </div>
      </Form>

      <Heading className="mt-10">Passkeys</Heading>
      <p className="mt-1 mb-6 text-muted">Log in with your finger, face or PIN instead of a password. A passkey stays on your device or in your password manager.</p>
      <Load query={useQuery(trpc.accounts.passkeys.queryOptions())}>
        {({ confirmed, passkeys }) => (
          <>
            {passkeys.length > 0 && <Passkeys passkeys={passkeys} locked={!confirmed} />}
            {!hasPasskeys ? <p className="text-muted">This browser cannot make passkeys.</p> : confirmed ? <AddPasskey /> : <ConfirmPassword />}
          </>
        )}
      </Load>
    </SettingsPage>
  )
}

function Passkeys({ passkeys, locked }: { passkeys: Answer['accounts']['passkeys']['passkeys']; locked: boolean }) {
  const remove = useMutation(
    trpc.accounts.removePasskey.mutationOptions({
      onSuccess: () => toast('Passkey removed.', 'success'),
      onError: (error) => toast(failure(error).message, 'danger'),
    }),
  )
  return (
    <ul className="mb-6 divide-y divide-line rounded-md border border-line bg-surface">
      {passkeys.map(({ id, name, created_at, last_used_at }) => (
        <li key={id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div className="min-w-0">
            <p className="font-medium wrap-anywhere">{name}</p>
            <p className="text-sm text-muted">
              Added <Time value={created_at} only="day" />
              {last_used_at && (
                <>
                  , last used <Time value={last_used_at} only="day" />
                </>
              )}
            </p>
          </div>
          {!locked && (
            <Button
              size="sm"
              busy={remove.isPending && remove.variables.id === id}
              aria-label={`Remove ${name}`}
              confirm={`Remove the passkey "${name}"? You can no longer log in with it.`}
              onClick={() => remove.mutate({ id })}
            >
              Remove
            </Button>
          )}
        </li>
      ))}
    </ul>
  )
}

const nameForm = z.object({ name: passkeyForm.shape.name })

function AddPasskey() {
  const form = useForm(
    nameForm,
    {
      async mutationFn({ name }: { name: string }) {
        const optionsJSON = await api.accounts.newPasskeyOptions.mutate()
        const response = await startRegistration({ optionsJSON }).catch((error: Error) => {
          const there = error.name === 'InvalidStateError'
          throw Object.assign(new Error(there ? 'This device has a passkey for this site already.' : 'No passkey was made. Try again when you are ready.'), { status: 400 })
        })
        return api.accounts.addPasskey.mutate({ name, response })
      },
    },
    {
      values: { name: '' },
      saved: 'Passkey added.',
      done() {
        form.reset()
      },
    },
  )
  return (
    <Form form={form}>
      <Input label="Name" description="So you know which one it is, such as My phone." required maxLength={100} {...form.field('name')} />
      <div>
        <Submit icon="finger-print">Add a passkey</Submit>
      </div>
    </Form>
  )
}
