import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { type DisplayMode, displayModes } from '../../../shared/forums.ts'
import { type Answer, api, queryClient, trpc } from '../../app/api.ts'
import { Alert, Badge, Button, cx, Load, Menu, MenuItem, MenuSeparator, Pagination, Select, Switch, TextLink, useList } from '../../ui/index.ts'
import { act, By, MoveDiscussion, removeQuestion, useDiscussionActions } from './parts.tsx'
import { Post } from './post.tsx'

export type ThreadData = Answer['forums']['thread']

/** The post that the address asks for: #post-12. */
const useTarget = (): number | null => {
  const [, id] = /^#post-(\d{1,15})$/.exec(useLocation().hash) ?? []
  return id ? Number(id) : null
}

/** The page of the discussion that the address asks for, or the page that this post is on. */
export function useThread(discussionId: number) {
  const [{ page }] = useList({ page: 1 })
  const post = useTarget()
  return useQuery(
    trpc.forums.thread.queryOptions({ discussionId, page, post }, { placeholderData: (before: ThreadData | undefined) => (before?.id === discussionId ? before : undefined) }),
  )
}

/** The one discussion of a forum without a list, on the page of the activity itself. */
export function SingleThread({ discussionId }: { discussionId: number }) {
  return <Load query={useThread(discussionId)}>{(thread) => <Thread thread={thread} embedded />}</Load>
}

const indent = ['', 'ms-4 sm:ms-6', 'ms-8 sm:ms-12', 'ms-8 sm:ms-18', 'ms-8 sm:ms-24']

export function Thread({ thread, embedded = false }: { thread: ThreadData; embedded?: boolean }) {
  const { mode, posts, locked, staff } = thread
  const target = useTarget()
  const fresh = useFreshPosts(thread)
  const setMode = useMutation(trpc.forums.setMode.mutationOptions(act()))

  // The posts come after the page, so the browser has not found the one in the address.
  const isHere = posts.some((post) => post.id === target)
  useEffect(() => {
    if (!isHere) return
    const post = document.getElementById(`post-${target}`)
    post?.scrollIntoView()
    post?.focus({ preventScroll: true })
  }, [isHere, target])

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Select
          size="sm"
          className="w-full sm:w-auto"
          label="Display mode"
          hideLabel
          options={displayModes}
          value={setMode.isPending ? setMode.variables.mode : mode}
          onChange={(mode: DisplayMode) => setMode.mutate({ mode })}
        />
        {!embedded && thread.pinned && <Badge tone="info">Pinned</Badge>}
        {!embedded && thread.hidden && <Badge tone="warning">Hidden from students now</Badge>}
        <Actions thread={thread} />
      </div>

      {locked && <Alert className="mb-4">This discussion is locked. {staff ? 'Students can read it but not reply.' : 'You can read it but not reply.'}</Alert>}
      {thread.hidesReplies && (
        <Alert className="mb-4">
          {thread.total > 0 ? 'Thank you for your answer. You will see what others wrote once the time to change yours is over.' : 'Post your answer to see what others answered.'}
        </Alert>
      )}

      <div className="space-y-4">
        {posts.map((post) => {
          const id = `post-${post.id}`
          const place = mode.startsWith('flat') ? '' : indent[post.depth]
          if (post.removed) {
            return (
              <article key={id} id={id} tabIndex={-1} className={cx('rounded-md border border-dashed border-line px-4 py-3 text-sm text-muted', place)}>
                This message was removed.
              </article>
            )
          }
          const isNew = post.isNew || fresh.has(post.id)
          const message = <Post key={id} post={post} thread={thread} isNew={isNew} level={embedded ? 'h2' : 'h3'} />
          const label = `Message by ${post.author.name}`
          return mode === 'threaded' && post.depth > 0 ? (
            <article key={id} id={id} tabIndex={-1} aria-label={label} className={cx('rounded-md', place)}>
              <details className="rounded-md border border-line bg-surface" open={post.id === target}>
                <summary className="cursor-pointer px-4 py-2 wrap-anywhere">
                  {isNew && (
                    <Badge tone="info" className="me-1">
                      New
                    </Badge>
                  )}
                  <span className="text-accent-content">{post.heading}</span>{' '}
                  <span className="text-sm text-muted">
                    <By name={post.author.name} at={post.created_at} />
                  </span>
                </summary>
                <div className="border-t border-line p-4">{message}</div>
              </details>
            </article>
          ) : (
            <article key={id} id={id} tabIndex={-1} aria-label={label} className={cx('rounded-md border border-line bg-surface p-4', isNew && 'border-s-4 border-s-accent', place)}>
              {message}
            </article>
          )
        })}
      </div>

      <Pagination page={thread.page} perPage={25} total={thread.total} />
      {!thread.canReply && !locked && <p className="mt-4 text-muted">You can read this discussion but not reply.</p>}
      {!embedded && <Neighbours thread={thread} />}
    </>
  )
}

/** New posts keep their mark while the page is open, although the server knows by then that they have been seen. */
function useFreshPosts({ id: discussionId, posts }: ThreadData): ReadonlySet<number> {
  const [fresh, setFresh] = useState<ReadonlySet<number>>(new Set())
  useEffect(() => {
    const postIds = posts.flatMap((post) => (!post.removed && post.isNew ? [post.id] : []))
    if (postIds.length === 0) return
    setFresh((now) => new Set([...now, ...postIds]))
    api.forums.seen.mutate({ discussionId, postIds }).then(
      // The numbers of unread posts elsewhere are old now, but nothing on this page is.
      () => queryClient.invalidateQueries({ refetchType: 'none' }),
      // They stay new until the next visit.
      () => {},
    )
  }, [discussionId, posts])
  return fresh
}

/** The subscription and the three dots at the right. */
function Actions({ thread }: { thread: ThreadData }) {
  const { id: discussionId, starred, pinned, locked, single, staff, otherForums } = thread
  const [moving, setMoving] = useState(false)
  const navigate = useNavigate()
  const actions = useDiscussionActions(discussionId, () => navigate(`/activities/${thread.top.activityId}`))
  const follow = useMutation(
    trpc.forums.follow.mutationOptions(act(({ on }: { on: boolean }) => (on ? 'You will be told about new posts here.' : 'You will no longer be told about new posts here.'))),
  )
  return (
    <div className="ms-auto flex flex-wrap items-center gap-3">
      {thread.canChoose && (
        <Switch label="Subscribe" value={follow.isPending ? follow.variables.on : thread.follows} onChange={(on: boolean) => follow.mutate({ discussionId, on })} />
      )}
      <Menu trigger={<Button size="sm" variant="ghost" icon="ellipsis-vertical" aria-label="Discussion actions" />}>
        <MenuItem icon="star" onSelect={() => actions.star(!starred)}>
          {starred ? 'Unstar this discussion' : 'Star this discussion'}
        </MenuItem>
        {staff && !single && (
          <MenuItem icon="bookmark" onSelect={() => actions.pin(!pinned)}>
            {pinned ? 'Unpin this discussion' : 'Pin this discussion'}
          </MenuItem>
        )}
        {staff && (
          <MenuItem icon={locked ? 'lock-open' : 'lock-closed'} onSelect={() => actions.lock(!locked)}>
            {locked ? 'Unlock this discussion' : 'Lock this discussion'}
          </MenuItem>
        )}
        {otherForums.length > 0 && (
          <MenuItem icon="arrow-right" onSelect={() => setMoving(true)}>
            Move this discussion
          </MenuItem>
        )}
        {staff && !single && (
          <>
            <MenuSeparator />
            <MenuItem icon="trash" danger confirm={removeQuestion} onSelect={actions.remove}>
              Delete discussion
            </MenuItem>
          </>
        )}
      </Menu>
      <MoveDiscussion discussion={moving ? thread : null} forums={otherForums} onClose={() => setMoving(false)} />
    </div>
  )
}

const Neighbours = ({ thread: { newer, older, top } }: { thread: ThreadData }) => (
  <nav aria-label="Discussions" className="mt-6 flex items-center justify-between gap-3 border-t border-line pt-4">
    {newer ? (
      <Button variant="ghost" icon="chevron-left" to={`/discussions/${newer.id}`} aria-label={`Newer discussion: ${newer.title}`} title={newer.title} />
    ) : (
      <span className="size-10" />
    )}
    <TextLink to={`/activities/${top.activityId}`}>Go to all discussions</TextLink>
    {older ? (
      <Button variant="ghost" icon="chevron-right" to={`/discussions/${older.id}`} aria-label={`Older discussion: ${older.title}`} title={older.title} />
    ) : (
      <span className="size-10" />
    )}
  </nav>
)
