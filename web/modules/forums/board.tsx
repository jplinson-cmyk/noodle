import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { type ReactNode, useState } from 'react'
import { useNavigate } from 'react-router'
import { type Answer, trpc } from '../../app/api.ts'
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  cx,
  EmptyState,
  FileList,
  Icon,
  Input,
  Load,
  Markdown,
  Menu,
  MenuItem,
  MenuSeparator,
  Pagination,
  SortHeader,
  Switch,
  Table,
  TextLink,
  Time,
  useList,
} from '../../ui/index.ts'
import { Author, act, By, GroupMenu, MoveDiscussion, removeQuestion, repliesText, Unread, useDiscussionActions } from './parts.tsx'
import { SingleThread } from './thread.tsx'

type Data = Answer['forums']['board']
type Discussion = Data['discussions'][number]
type Row = { discussion: Discussion; board: Data; onMove: (discussion: Discussion) => void }

/** What stands on the page of the activity: the list of discussions, or the one discussion of a single simple forum. */
export default function ForumHome({ activityId }: { activityId: number }) {
  const [list, setList] = useList({ sort: 'last', dir: 'desc', page: 1, group: 0 })
  // The server makes the usual order of anything else that stands in the address.
  const order = list as { sort: 'last'; dir: 'desc' }
  const board = useQuery(trpc.forums.board.queryOptions({ activityId, ...list, ...order }, { placeholderData: keepPreviousData }))
  return (
    <Load query={board}>
      {(data) =>
        data.kind !== 'single' ? (
          <Board activityId={activityId} board={data} list={list} setList={setList} />
        ) : data.single !== null ? (
          <SingleThread discussionId={data.single} />
        ) : (
          <EmptyState icon="chat-bubble-left-right" title="This discussion was removed">
            Staff can save the settings of this forum to start it again.
          </EmptyState>
        )
      }
    </Load>
  )
}

type List = { sort: string; dir: string; page: number; group: number }

function Board({ activityId, board, list, setList }: { activityId: number; board: Data; list: List; setList: (change: Partial<List>) => void }) {
  const [moving, setMoving] = useState<Discussion | null>(null)
  const subscribe = useMutation(
    trpc.forums.subscribe.mutationOptions(
      act(({ on }: { on: boolean }) => (on ? 'You will be told about new posts in this forum.' : 'You will no longer be told about this forum.')),
    ),
  )
  const track = useMutation(trpc.forums.track.mutationOptions(act()))
  const markAllRead = useMutation(trpc.forums.markAllRead.mutationOptions(act()))
  const { announcements, discussions, staff } = board
  const name = announcements ? 'Announcements' : 'Discussions'

  return (
    <section aria-labelledby="discussions-heading">
      <h2 id="discussions-heading" className="sr-only">
        {name}
      </h2>
      {board.kind === 'qanda' && !staff && <Alert className="mb-4">Post your answer to a question to see what others answered.</Alert>}
      {!announcements && <GroupMenu menu={board.menu} value={board.group} staff={staff} onChange={(group) => setList({ group })} />}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        {board.create && (
          <Button variant="primary" to={`/activities/${activityId}/discussions/create`}>
            {announcements ? 'Add an announcement' : 'Add discussion topic'}
          </Button>
        )}
        {board.graded && <Button to={`/activities/${activityId}/grade-people`}>Grade people</Button>}
        <Search activityId={activityId} />
      </div>

      {(board.canChoose || board.canTrack || board.hasUnread) && (
        <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-3">
          {board.canChoose && (
            <Switch
              label="Subscribe to forum"
              value={subscribe.isPending ? subscribe.variables.on : board.follows}
              onChange={(on: boolean) => subscribe.mutate({ activityId, on })}
            />
          )}
          {board.canTrack && (
            <Button size="sm" variant="ghost" onClick={() => track.mutate({ activityId, on: !board.tracks })}>
              {board.tracks ? 'Do not track unread posts' : 'Track unread posts'}
            </Button>
          )}
          {board.hasUnread && (
            <Button size="sm" variant="ghost" onClick={() => markAllRead.mutate({ activityId })}>
              Mark all as read
            </Button>
          )}
        </div>
      )}

      {board.createRefusal ? (
        <p className="mb-4 text-muted">{board.createRefusal}</p>
      ) : (
        announcements && !staff && <p className="mb-4 text-muted">Only staff can post announcements. Everyone in the course is told about new ones.</p>
      )}

      {discussions.length === 0 ? (
        <Card>
          <EmptyState icon="chat-bubble-left-right" title={announcements ? 'No announcements yet' : 'No discussions yet'} />
        </Card>
      ) : board.kind === 'blog' ? (
        <ul className="space-y-4">
          {discussions.map((discussion) => (
            <li key={discussion.id}>
              <BlogTopic discussion={discussion} board={board} onMove={setMoving} />
            </li>
          ))}
        </ul>
      ) : (
        <DiscussionTable name={name} list={list} setList={setList}>
          {discussions.map((discussion) => (
            <TableRow key={discussion.id} discussion={discussion} board={board} onMove={setMoving} />
          ))}
        </DiscussionTable>
      )}

      <Pagination page={board.page} perPage={25} total={board.total} />
      <MoveDiscussion discussion={moving} forums={board.otherForums} onClose={() => setMoving(null)} />
    </section>
  )
}

function Search({ activityId }: { activityId: number }) {
  const navigate = useNavigate()
  const [words, setWords] = useState('')
  return (
    <search className="min-w-0 sm:ms-auto">
      <form
        className="flex gap-1"
        onSubmit={(event) => {
          event.preventDefault()
          navigate(`/activities/${activityId}/search?${new URLSearchParams({ search: words })}`)
        }}
      >
        <Input type="search" maxLength={100} size="sm" label="Search forum" hideLabel placeholder="Search forum" inputClass="w-44" value={words} onChange={setWords} />
        <Button type="submit" size="sm" icon="magnifying-glass" aria-label="Search" />
      </form>
    </search>
  )
}

/** The numbers and dates are best with the largest first, so that is what the first press gives. */
function DiscussionTable({ name, list, setList, children }: { name: string; list: List; setList: (change: Partial<List>) => void; children: ReactNode }) {
  const order = (change: { sort: string; dir: string }) => setList(change.sort !== list.sort && ['replies', 'last'].includes(change.sort) ? { ...change, dir: 'desc' } : change)
  const heading = { list, onChange: order }
  return (
    <Table
      label={name}
      head={
        <>
          <th scope="col" className="w-10">
            <span className="sr-only">Starred</span>
          </th>
          <SortHeader column="title" {...heading}>
            Discussion
          </SortHeader>
          <SortHeader column="starter" className="min-w-40 max-md:hidden" {...heading}>
            Started by
          </SortHeader>
          <SortHeader column="last" className="min-w-40 max-md:hidden" {...heading}>
            Last post
          </SortHeader>
          <SortHeader column="replies" className="max-md:hidden" {...heading}>
            Replies
          </SortHeader>
          <th scope="col" className="w-10">
            <span className="sr-only">Actions</span>
          </th>
        </>
      }
    >
      {children}
    </Table>
  )
}

function TableRow({ discussion, board, onMove }: Row) {
  const { id, title, starter, last, starred, unread, replies } = discussion
  const actions = useDiscussionActions(id)
  const address = `/discussions/${id}`
  return (
    <tr>
      <td className="align-top">
        <button
          type="button"
          aria-pressed={starred}
          aria-label={`Star ${title}`}
          onClick={() => actions.star(!starred)}
          className={cx('flex size-8 items-center justify-center rounded-full hover:bg-sunk-strong', starred ? 'text-warning' : 'text-muted')}
        >
          <Icon name="star" size={starred ? 20 : 24} className="size-5" />
        </button>
      </td>
      <th scope="row" className="min-w-40 text-start align-top font-normal">
        <Marks discussion={discussion} />
        <TextLink to={address} className={cx('wrap-anywhere', unread > 0 && 'font-bold')}>
          {title}
        </TextLink>
        {discussion.group && <span className="block text-sm text-muted">{discussion.group}</span>}
        <span className="mt-1 block text-sm text-muted md:hidden">
          Started by {starter.name}, {repliesText(replies).toLowerCase()}, <Time value={last?.at ?? discussion.created_at} /> <Unread count={unread} />
        </span>
      </th>
      <td className="align-top max-md:hidden">
        <div className="flex items-center gap-2">
          <Avatar {...starter} />
          <span className="min-w-0 text-sm">
            <span className="block wrap-anywhere text-ink">{starter.name}</span>
            <Time value={discussion.created_at} className="text-muted" />
          </span>
        </div>
      </td>
      <td className="align-top max-md:hidden">
        {last && (
          <div className="flex items-center gap-2">
            <Avatar {...last.by} />
            <span className="min-w-0 text-sm">
              <span className="block wrap-anywhere text-ink">{last.by.name}</span>
              <TextLink to={`${address}#post-${last.id}`}>
                <Time value={last.at} />
              </TextLink>
            </span>
          </div>
        )}
      </td>
      <td className="align-top whitespace-nowrap max-md:hidden">
        {replies} <Unread count={unread} />
      </td>
      <td className="text-end align-top">
        <DiscussionMenu discussion={discussion} board={board} onMove={onMove} />
      </td>
    </tr>
  )
}

function BlogTopic({ discussion, board, onMove }: Row) {
  const { id, title, starter, opening } = discussion
  return (
    <article className="rounded-md border border-line bg-surface p-4" aria-labelledby={`topic-${id}`}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <Author {...starter}>
            <h3 id={`topic-${id}`} className="text-xl/6 font-bold wrap-anywhere text-ink">
              <Marks discussion={discussion} />
              {title}
            </h3>
            <p className="text-sm text-muted">
              <By name={starter.name} at={discussion.created_at} />
            </p>
          </Author>
        </div>
        <DiscussionMenu discussion={discussion} board={board} onMove={onMove} />
      </div>
      {opening && (
        <>
          <Markdown text={opening.body} className="mt-3" />
          <FileList files={opening.files} className="mt-3" />
        </>
      )}
      <p className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        <TextLink to={`/discussions/${id}`}>
          Discuss this topic<span className="sr-only">: {title}</span>
        </TextLink>
        <span className="text-muted">{repliesText(discussion.replies)}</span>
        <Unread count={discussion.unread} />
      </p>
    </article>
  )
}

/** What stands before the title of a discussion in a list. */
const Marks = ({ discussion: { pinned, locked, hidden } }: { discussion: Discussion }) => (
  <>
    {pinned && (
      <>
        <Icon name="bookmark" size={16} className="me-1 inline text-muted" />
        <span className="sr-only">Pinned: </span>
      </>
    )}
    {locked && (
      <Badge icon="lock-closed" className="me-1">
        Locked
      </Badge>
    )}
    {hidden && (
      <Badge tone="warning" className="me-1">
        Hidden from students now
      </Badge>
    )}
  </>
)

/** The three dots of one row in the list. */
function DiscussionMenu({ discussion, board, onMove }: Row) {
  const { id: discussionId, title, starred, follows, pinned, locked } = discussion
  const actions = useDiscussionActions(discussionId)
  const follow = useMutation(trpc.forums.follow.mutationOptions(act()))
  const markRead = useMutation(trpc.forums.markRead.mutationOptions(act()))
  return (
    <Menu trigger={<Button size="sm" variant="ghost" icon="ellipsis-vertical" aria-label={`Actions for ${title}`} />}>
      <MenuItem icon="star" onSelect={() => actions.star(!starred)}>
        {starred ? 'Unstar this discussion' : 'Star this discussion'}
      </MenuItem>
      {board.canChoose && (
        <MenuItem icon="envelope" onSelect={() => follow.mutate({ discussionId, on: !follows })}>
          {follows ? 'Unsubscribe from this discussion' : 'Subscribe to this discussion'}
        </MenuItem>
      )}
      {discussion.unread > 0 && (
        <MenuItem icon="check" onSelect={() => markRead.mutate({ discussionId })}>
          Mark as read
        </MenuItem>
      )}
      {board.staff && (
        <>
          <MenuSeparator />
          <MenuItem icon="bookmark" onSelect={() => actions.pin(!pinned)}>
            {pinned ? 'Unpin this discussion' : 'Pin this discussion'}
          </MenuItem>
          <MenuItem icon={locked ? 'lock-open' : 'lock-closed'} onSelect={() => actions.lock(!locked)}>
            {locked ? 'Unlock this discussion' : 'Lock this discussion'}
          </MenuItem>
          {board.otherForums.length > 0 && (
            <MenuItem icon="arrow-right" onSelect={() => onMove(discussion)}>
              Move this discussion
            </MenuItem>
          )}
          <MenuItem icon="trash" danger confirm={removeQuestion} onSelect={actions.remove}>
            Delete discussion
          </MenuItem>
        </>
      )}
    </Menu>
  )
}
