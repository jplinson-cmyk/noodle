import { Button } from '../ui/button.tsx'
import { LoginHeader, PageHeader } from '../ui/page.tsx'
import type { Failure } from './failure.ts'
import { useCurrentPerson } from './start.ts'

function words({ status, message, wait = 60 }: Failure): [string, string] {
  if (status === 401) return ['Log in first', 'This page is for people who are logged in.']
  // The server may say why, such as what to finish first.
  if (status === 403)
    return [
      'You cannot open this page',
      message && !message.startsWith('You are not allowed') ? message : 'Your account does not have access to it. If you think it should, ask your teacher or administrator.',
    ]
  if (status === 404) return ['Page not found', 'It may have been moved or deleted, or it is not open to you yet.']
  if (status === 429) return ['Too many tries', wait <= 60 ? 'Wait a minute, then try again.' : `Try again in ${Math.ceil(wait / 60)} minutes.`]
  if (status === 503) return ['Back soon', message]
  if (status === 0) return ['No connection', message]
  return ['Something went wrong', 'It is not your fault. Try again in a few minutes. If it keeps happening, tell your administrator.']
}

/** The page in place of one that cannot be opened. People who are logged in keep the site around them. */
export function Problem({ failure }: { failure: Failure }) {
  const person = useCurrentPerson()
  const [title, text] = words(failure)
  const again = failure.status === 0 || failure.status >= 500
  const button = again ? (
    <Button variant="primary" onClick={() => location.reload()} className={person ? '' : 'w-full'}>
      Try again
    </Button>
  ) : (
    <Button variant="primary" to={person ? '/dashboard' : '/login'} className={person ? '' : 'w-full'}>
      {person ? 'Go to your dashboard' : 'Log in'}
    </Button>
  )
  return person ? (
    <div className="space-y-4">
      <PageHeader title={title} />
      <p>{text}</p>
      {button}
    </div>
  ) : (
    <div className="mx-auto flex max-w-[400px] flex-col gap-6">
      <LoginHeader title={title}>{text}</LoginHeader>
      {button}
    </div>
  )
}

export const NotFound = () => <Problem failure={{ status: 404, message: '', fields: {} }} />
