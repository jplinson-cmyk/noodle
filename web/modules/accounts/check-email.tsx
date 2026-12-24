import { useMutation, useQuery } from '@tanstack/react-query'
import { Navigate } from 'react-router'
import { trpc } from '../../app/api.ts'
import { failure } from '../../app/failure.ts'
import { logOut, startQuery, useArrivalPage, usePerson } from '../../app/start.ts'
import { Alert, Button, LoginHeader } from '../../ui/index.ts'

/** "Check your email", until the address is confirmed. */
export default function CheckEmail() {
  const { email, verified, next } = usePerson()
  const arrival = useArrivalPage()
  // Whoever comes back from the tab with the link goes on at once.
  useQuery({ ...startQuery, refetchOnWindowFocus: 'always' })
  const again = useMutation(trpc.accounts.resendVerifyLink.mutationOptions())
  if (verified) return <Navigate to={next ?? arrival} replace />
  return (
    <div className="flex flex-col gap-6">
      <LoginHeader title="Check your email">We sent a link to {email}. Open it to confirm your address.</LoginHeader>
      {again.isSuccess && <Alert tone="success">We sent a new link.</Alert>}
      {again.error && (
        <Alert tone="danger" role="alert">
          {failure(again.error).message}
        </Alert>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" busy={again.isPending} onClick={() => again.mutate()}>
          Send the link again
        </Button>
        <Button variant="ghost" to="/settings/profile">
          Change my email address
        </Button>
        <Button variant="ghost" onClick={logOut}>
          Log out
        </Button>
      </div>
    </div>
  )
}
