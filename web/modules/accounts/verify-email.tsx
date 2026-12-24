import { useMutation } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useParams, useSearchParams } from 'react-router'
import { trpc } from '../../app/api.ts'
import { failure } from '../../app/failure.ts'
import { startAnew, useArrivalPage } from '../../app/start.ts'
import { Alert, Button, Loading, LoginHeader } from '../../ui/index.ts'

/** The page behind the link in the email. Opening it is the confirmation. */
export default function VerifyEmail() {
  const { id = '', hash = '' } = useParams()
  const [params] = useSearchParams()
  const arrival = useArrivalPage()
  const { mutate, error } = useMutation(
    trpc.accounts.verifyEmail.mutationOptions({
      onSuccess: () => startAnew(arrival),
    }),
  )
  // Once, when the link is opened
  useEffect(() => mutate({ id, hash, expires: params.get('expires') ?? '', signature: params.get('signature') ?? '' }), [])
  return (
    <div className="flex flex-col gap-6">
      <LoginHeader title="Confirm your email address" />
      {error ? (
        <>
          <Alert tone="danger" role="alert">
            {failure(error).message}
          </Alert>
          <Button to="/email/verify" className="w-full">
            Ask for a new link
          </Button>
        </>
      ) : (
        <Loading />
      )}
    </div>
  )
}
