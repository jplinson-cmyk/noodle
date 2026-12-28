import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { type MouseEvent, type ReactNode, useEffect, useRef } from 'react'
import { Link } from 'react-router'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Avatar, Button, cx, Icon, Load, Menu, MenuItem, SearchField, toast } from '../../ui/index.ts'
import { Ago, Count } from './parts.tsx'

/** Which of the three lists is shown, and what is looked for. */
export type At = { view: 'chats' | 'contacts' | 'requests'; search: string }
const views: Record<At['view'], string> = { chats: 'Chats', contacts: 'Contacts', requests: 'Requests' }

export const listQuery = trpc.messages.list.queryOptions(undefined, { refetchInterval: 30_000 })

const row = 'flex w-full items-center gap-3 px-3 py-2 text-start -outline-offset-2 hover:bg-sunk-strong'
const Nothing = ({ children }: { children: ReactNode }) => <p className="px-3 pb-3 text-sm text-muted">{children}</p>
const Title = ({ children }: { children: ReactNode }) => <h3 className="px-3 py-1 font-bold">{children}</h3>

type Props = { at: At; onChange: (now: Partial<At>) => void /** The conversation that is open beside the list. */; current: number | null; onOpen: (id: number) => void }

/** Conversations, contacts and requests, with the search above them. */
export function List({ at, onChange, current, onOpen }: Props) {
  const list = useQuery(listQuery)
  const write = useMutation(trpc.messages.write.mutationOptions(told))
  const writeTo = (userId: number) => write.mutate({ userId }, { onSuccess: ({ id }) => onOpen(id) })
  const { mutate: complete } = useMutation(trpc.messages.complete.mutationOptions())
  const incomplete = list.data?.incomplete ?? false
  useEffect(() => {
    if (incomplete) complete()
  }, [incomplete, complete])

  const text = at.search.trim().slice(0, 100)
  const view = at.view in views ? at.view : 'chats'
  return (
    <>
      <div className="space-y-3 p-3">
        <SearchField label="Search people and messages" placeholder="Search" value={at.search} onChange={(search) => onChange({ search })} className="w-full" />
        <fieldset aria-label="Show" className="flex gap-1">
          {Object.entries(views).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={view === key}
              onClick={() => onChange({ view: key as At['view'], search: '' })}
              className={cx('pill py-1! text-sm', view === key && 'is-current')}
            >
              {label}
              {key === 'requests' && Boolean(list.data?.requests) && <Count>{list.data?.requests}</Count>}
            </button>
          ))}
        </fieldset>
      </div>
      {text ? (
        <Found text={text} onOpen={onOpen} writeTo={writeTo} />
      ) : view === 'contacts' ? (
        <Contacts writeTo={writeTo} />
      ) : view === 'requests' ? (
        <Requests />
      ) : (
        <Load query={list} loading={<Nothing>Loading</Nothing>}>
          {({ conversations }) => <Chats conversations={conversations} current={current} onOpen={onOpen} />}
        </Load>
      )}
    </>
  )
}

type Chat = Answer['messages']['list']['conversations'][number]

function Chats({ conversations, ...rest }: { conversations: Chat[] } & Pick<Props, 'current' | 'onOpen'>) {
  const sections: [label: string, empty: string, chats: Chat[]][] = [
    ['Starred', 'No starred conversations', conversations.filter((chat) => chat.starred)],
    ['Group', '', conversations.filter((chat) => !chat.starred && chat.type === 'group')],
    ['Private', 'No private conversations', conversations.filter((chat) => !chat.starred && chat.type !== 'group')],
  ]
  return sections.map(
    ([label, empty, chats]) =>
      (chats.length > 0 || empty) && (
        <details key={label} open>
          <summary className="cursor-pointer px-3 py-1.5 font-bold">
            {label} <span className="font-normal text-muted">({chats.length})</span>
          </summary>
          {chats.map((chat) => (
            <ChatRow key={chat.id} chat={chat} {...rest} />
          ))}
          {!chats.length && <Nothing>{empty}</Nothing>}
        </details>
      ),
  )
}

function ChatRow({ chat, current, onOpen }: { chat: Chat } & Pick<Props, 'current' | 'onOpen'>) {
  const isCurrent = chat.id === current
  const link = useRef<HTMLAnchorElement>(null)
  // The list starts anew with every conversation, and the open one may stand far down.
  useEffect(() => {
    if (isCurrent) link.current?.scrollIntoView({ block: 'nearest' })
  }, [isCurrent])
  const press = (event: MouseEvent) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return
    event.preventDefault()
    onOpen(chat.id)
  }
  return (
    <Link ref={link} to={`/messages/${chat.id}`} onClick={press} aria-current={isCurrent || undefined} className={cx(row, isCurrent && 'bg-accent-soft')}>
      {chat.type === 'group' ? (
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-neutral-soft text-neutral-ink">
          <Icon name="user-group" size={20} />
        </span>
      ) : (
        <Avatar name={chat.name} picture={chat.picture} />
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1">
          <span className={cx('truncate', chat.unread ? 'font-bold' : 'font-medium')}>{chat.name}</span>
          {chat.muted && (
            <>
              <Icon name="bell-slash" size={16} className="text-muted" />
              <span className="sr-only">Muted</span>
            </>
          )}
        </span>
        {chat.last && <span className="block truncate text-sm text-muted">{chat.last.text}</span>}
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1 text-xs text-muted">
        {chat.last && <Ago value={chat.last.at} short />}
        {chat.unread > 0 && (
          <Count>
            {chat.unread}
            <span className="sr-only"> unread</span>
          </Count>
        )}
      </span>
    </Link>
  )
}

type Somebody = Answer['messages']['contacts'][number]
const PersonButton = ({ person, onClick, className }: { person: Somebody; onClick: () => void; className?: string }) => (
  <button type="button" onClick={onClick} className={cx(row, className)}>
    <Avatar name={person.name} picture={person.picture} />
    <span className="min-w-0 truncate">{person.name}</span>
  </button>
)

const found = (count: number, what: [one: string, more: string]) => `${count} ${what[count === 1 ? 0 : 1]} found`

function Found({ text, onOpen, writeTo }: { text: string; onOpen: Props['onOpen']; writeTo: (userId: number) => void }) {
  return (
    <Load query={useQuery(trpc.messages.search.queryOptions({ text }, { placeholderData: keepPreviousData }))} loading={<Nothing>Loading</Nothing>}>
      {({ people, messages }) => (
        <>
          <p role="status" className="sr-only">
            {found(people.length, ['person', 'people'])}, {found(messages.length, ['message', 'messages'])}
          </p>
          <Title>People</Title>
          {people.map((person) => (
            <PersonButton key={person.id} person={person} onClick={() => writeTo(person.id)} />
          ))}
          {!people.length && <Nothing>Nobody found</Nothing>}
          <Title>Messages</Title>
          {messages.map((message) => (
            <button
              key={message.id}
              type="button"
              onClick={() => onOpen(message.conversationId)}
              className="block w-full px-3 py-2 text-start -outline-offset-2 hover:bg-sunk-strong"
            >
              <span className="block truncate font-medium">{message.sender}</span>
              <span className="block truncate text-sm text-muted">{message.text}</span>
            </button>
          ))}
          {!messages.length && <Nothing>No messages found</Nothing>}
        </>
      )}
    </Load>
  )
}

function Contacts({ writeTo }: { writeTo: (userId: number) => void }) {
  const remove = useMutation(trpc.messages.removeContact.mutationOptions(told))
  const block = useMutation(trpc.messages.block.mutationOptions(told))
  return (
    <Load query={useQuery(trpc.messages.contacts.queryOptions())} loading={<Nothing>Loading</Nothing>} empty={<Nothing>No contacts</Nothing>}>
      {(contacts) =>
        contacts.map((person) => (
          <div key={person.id} className="flex items-center gap-1 pe-2 hover:bg-sunk-strong">
            <PersonButton person={person} onClick={() => writeTo(person.id)} className="min-w-0 flex-1" />
            <Menu trigger={<Button size="sm" variant="ghost" icon="ellipsis-vertical" aria-label={`Actions for ${person.name}`} />}>
              <MenuItem confirm={`Remove ${person.name} from your contacts?`} onSelect={() => remove.mutate({ userId: person.id })}>
                Remove from contacts
              </MenuItem>
              <MenuItem danger confirm={blockQuestion(person.name)} onSelect={() => block.mutate({ userId: person.id })}>
                Block user
              </MenuItem>
            </Menu>
          </div>
        ))
      }
    </Load>
  )
}

export const blockQuestion = (name: string) => `Block ${name}? They will not be able to write to you.`

function Requests() {
  const accept = useMutation(trpc.messages.acceptContact.mutationOptions({ ...told, onSuccess: () => toast('Contact added.', 'success') }))
  const decline = useMutation(trpc.messages.removeContact.mutationOptions(told))
  return (
    <Load query={useQuery(trpc.messages.requests.queryOptions())} loading={<Nothing>Loading</Nothing>} empty={<Nothing>No contact requests</Nothing>}>
      {(requests) =>
        requests.map((person) => (
          <div key={person.id} className="space-y-2 px-3 py-2">
            <p className="flex items-center gap-3">
              <Avatar name={person.name} picture={person.picture} />
              <span className="min-w-0 truncate">{person.name}</span>
            </p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="primary" onClick={() => accept.mutate({ userId: person.id })} aria-label={`Accept ${person.name}`}>
                Accept
              </Button>
              <Button size="sm" onClick={() => decline.mutate({ userId: person.id })} aria-label={`Decline ${person.name}`}>
                Decline
              </Button>
            </div>
          </div>
        ))
      }
    </Load>
  )
}
