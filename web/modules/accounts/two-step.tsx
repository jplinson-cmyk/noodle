import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import { type Answer, trpc } from '../../app/api.ts'
import { failure } from '../../app/failure.ts'
import { useArrivalPage } from '../../app/start.ts'
import { Alert, Badge, Button, Card, ErrorText, Form, Heading, Input, Load, Modal, ModalButtons, ModalClose, PageHeader, Submit, toast, useForm } from '../../ui/index.ts'
import { ConfirmPassword } from './parts.tsx'

type Page = Answer['accounts']['twoStep']

export default function TwoStep() {
  const page = useQuery(trpc.accounts.twoStep.queryOptions())
  const [codes, setCodes] = useState<string[] | null>(null)
  return (
    <div className="max-w-2xl">
      <PageHeader title="Two-step sign-in">After your password you also type a code from an app on your phone. Someone who learns your password still cannot get in.</PageHeader>
      <Load whole query={page}>
        {(page) => (
          <>
            {!page.on && page.required && (
              <Alert tone="warning" className="mb-4">
                This site asks you to use two-step sign-in. Set it up to go on.
              </Alert>
            )}
            <Card>
              {!page.confirmed ? (
                <ConfirmPassword />
              ) : page.on ? (
                <On required={page.required} codes={codes} setCodes={setCodes} />
              ) : page.setup ? (
                <SetUp setup={page.setup} setCodes={setCodes} />
              ) : (
                <Off />
              )}
            </Card>
          </>
        )}
      </Load>
    </div>
  )
}

function Off() {
  const start = useMutation(trpc.accounts.startTwoStep.mutationOptions())
  return (
    <>
      <p className="mb-4 flex flex-wrap items-center gap-2">
        <Badge>Off</Badge> You log in with your password only.
      </p>
      <Button variant="primary" busy={start.isPending} onClick={() => start.mutate()}>
        Set up two-step sign-in
      </Button>
      <ErrorText className="mt-2">{start.error && failure(start.error).message}</ErrorText>
    </>
  )
}

const codeForm = z.object({ code: z.string().min(1, 'Fill in the code.') })

function SetUp({ setup, setCodes }: { setup: NonNullable<Page['setup']>; setCodes: (codes: string[]) => void }) {
  const cancel = useMutation(trpc.accounts.cancelTwoStep.mutationOptions())
  const form = useForm(codeForm, trpc.accounts.confirmTwoStep.mutationOptions(), { values: { code: '' }, saved: 'Two-step sign-in is on.', done: ({ codes }) => setCodes(codes) })
  return (
    <ol className="flex list-decimal flex-col gap-6 ps-5">
      <li>
        <p>Open an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or your password manager.</p>
      </li>
      <li>
        <p>Scan this picture with it.</p>
        <Picture svg={setup.qr} />
        <p className="mt-3 text-muted">Cannot scan it? Type this key into the app instead:</p>
        <p className="mt-1 font-mono wrap-anywhere select-all">{setup.secret}</p>
      </li>
      <li>
        <Form form={form} className="flex max-w-xs flex-col gap-4">
          <Input label="Type the 6 digits the app shows" inputMode="numeric" autoComplete="one-time-code" maxLength={20} required {...form.field('code')} />
          <div className="flex flex-wrap gap-2">
            <Submit>Turn on</Submit>
            <Button busy={cancel.isPending} onClick={() => cancel.mutate()}>
              Cancel
            </Button>
          </div>
        </Form>
      </li>
    </ol>
  )
}

/** As a blob, because the Content-Security-Policy has no room for pictures in the page itself. */
function Picture({ svg }: { svg: string }) {
  const [address, setAddress] = useState<string>()
  useEffect(() => {
    const made = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
    setAddress(made)
    return () => URL.revokeObjectURL(made)
  }, [svg])
  return <img src={address} alt="QR code for your authenticator app" width={224} height={224} className="mt-3 rounded-md border border-line bg-white p-3" />
}

function On({ required, codes, setCodes }: { required: boolean; codes: string[] | null; setCodes: (codes: string[] | null) => void }) {
  const arrival = useArrivalPage()
  const show = useMutation(trpc.accounts.showRecoveryCodes.mutationOptions({ onSuccess: ({ codes }) => setCodes(codes) }))
  const make = useMutation(
    trpc.accounts.makeRecoveryCodes.mutationOptions({
      onSuccess({ codes }) {
        setCodes(codes)
        toast('New codes made. The old ones no longer work.', 'success')
      },
    }),
  )
  const off = useMutation(
    trpc.accounts.turnOffTwoStep.mutationOptions({
      onSuccess() {
        setCodes(null)
        toast('Two-step sign-in is off.', 'success')
      },
    }),
  )
  const wrong = show.error ?? make.error ?? off.error
  return (
    <div className="flex flex-col gap-6">
      <p className="flex flex-wrap items-center gap-2">
        <Badge tone="success">On</Badge> You need your phone each time you log in.
      </p>
      <ErrorText>{wrong && failure(wrong).message}</ErrorText>

      <section className="flex flex-col gap-3">
        <Heading level={2} className="text-lg">
          Recovery codes
        </Heading>
        <p className="text-muted">Each code lets you in once if you do not have your phone. Keep them somewhere safe, such as a password manager.</p>
        {codes ? (
          <>
            <ul className="grid gap-2 rounded-md bg-sunk p-4 font-mono sm:grid-cols-2" aria-label="Recovery codes">
              {codes.map((code) => (
                <li key={code} className="select-all">
                  {code}
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              <Button busy={make.isPending} confirm="Make new codes? The old ones stop working." onClick={() => make.mutate()}>
                Make new codes
              </Button>
              <Button variant="primary" to={arrival}>
                I have saved them, continue
              </Button>
            </div>
          </>
        ) : (
          <div>
            <Button busy={show.isPending} onClick={() => show.mutate()}>
              Show my recovery codes
            </Button>
          </div>
        )}
      </section>

      {required ? (
        <section className="flex flex-col gap-3">
          <Heading level={2} className="text-lg">
            New phone
          </Heading>
          <p className="text-muted">This site asks you to use two-step sign-in, so it stays on. You can move it to another phone.</p>
          <div>
            <Button
              busy={off.isPending}
              confirm="Set it up again now? Your old phone and recovery codes stop working at once, and the site opens again when the new phone is set up."
              onClick={() => off.mutate()}
            >
              Use another phone
            </Button>
          </div>
        </section>
      ) : (
        <div>
          <Modal title="Turn off two-step sign-in?" size="sm" trigger={<Button variant="danger">Turn off two-step sign-in</Button>}>
            <p>Your password alone will then be enough to log in.</p>
            <ModalButtons>
              <ModalClose>
                <Button variant="ghost">Keep it on</Button>
              </ModalClose>
              <Button variant="danger" busy={off.isPending} onClick={() => off.mutate()}>
                Turn off
              </Button>
            </ModalButtons>
          </Modal>
        </div>
      )}
    </div>
  )
}
