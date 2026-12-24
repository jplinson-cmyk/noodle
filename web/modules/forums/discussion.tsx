import { Navigate, useSearchParams } from 'react-router'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { Load } from '../../ui/index.ts'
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
  const query = useThread(discussionId)
  return (
    <Load query={query} whole>
      {({ activityId, title }) => (
        <ActivityPage activityId={activityId} query={query} heading={title}>
          {(thread) => <Thread thread={thread} />}
        </ActivityPage>
      )}
    </Load>
  )
}
