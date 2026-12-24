import { Navigate, useSearchParams } from 'react-router'
import { ForumPage, useNumber } from './parts.tsx'
import { Thread, useThread } from './thread.tsx'

export default function DiscussionPage() {
  const discussionId = useNumber('discussion')
  const [params] = useSearchParams()
  const post = params.get('post')
  // Links in mails and notices name the post in both ways, and from here on only one counts.
  if (post !== null) return <Navigate replace to={`/discussions/${discussionId}${/^\d+$/.test(post) ? `#post-${post}` : ''}`} />
  // Another discussion starts anew: what somebody was writing belongs to the first.
  return <Discussion key={discussionId} discussionId={discussionId} />
}

function Discussion({ discussionId }: { discussionId: number }) {
  return (
    <ForumPage query={useThread(discussionId)} heading={(thread) => thread.title}>
      {(thread) => <Thread thread={thread} />}
    </ForumPage>
  )
}
