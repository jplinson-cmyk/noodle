import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { type FormEvent, type KeyboardEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { longestMessage, messageForm, messagesAtOnce } from '../../../shared/messages.ts'
import { forInput, showClock } from '../../../shared/time.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { type Failure, failure, told } from '../../app/failure.ts'
import { useClock } from '../../app/start.ts'
import { Button, Checkbox, cx, ErrorText, Menu, MenuItem, MenuSeparator, TextLink, toast } from '../../ui/index.ts'
import { wholeDate } from '../home/dates.ts'
import { blockQuestion } from './list.tsx'
import { Face } from './parts.tsx'

type Data = Answer['messages']['conversation']
type Message = Data['messages'][number]

/** gone: it cannot be opened, or not any more, such as after leaving the group. */
export function useConversation(conversationId: number, enabled = true): { data?: Data; gone: Failure | null; showOlder: () => void } {
  const [count, setCount] = useState(messagesAtOnce)
  const { data, error } = useQuery(
    trpc.messages.conversation.queryOptions(
      { conversationId, count },
      // What was refused is not asked for again: the page would come and go with every try.
      { enabled, refetchInterval: (query) => (query.state.data ? 10_000 : false), placeholderData: keepPreviousData },
    ),
  )
  // An address without a number is asked for as 0, which is nobody's conversation.
  const wrong = error && (conversationId ? failure(error) : { status: 404, message: '', fields: {} })
  return { data, gone: wrong && (!data || wrong.status === 404) ? wrong : null, showOlder: () => setCount(count + messagesAtOnce) }
}

type Props = {
  data: Data
  showOlder: () => void
  /** The button to the list, where the list does not stand beside it. */
  back: ReactNode
  onDeleted: () => void
}

export function Conversation({ data, showOlder, back, onDeleted }: Props) {
  /** Messages ticked for deletion, or null when nobody is choosing. */
  const [picked, setPicked] = useState<number[] | null>(null)
  const { log, toEnd, onScroll } = useScroll(data.messages)
  const { mutate: markRead } = useMutation(trpc.messages.read.mutationOptions())
  const { id: conversationId, unread } = data
  // Whoever has the conversation in front of them has read it.
  useEffect(() => {
    if (unread) markRead({ conversationId, messageId: unread })
  }, [conversationId, unread, markRead])

  return (
    <section aria-label="Conversation" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex shrink-0 items-center gap-2 border-b border-line p-2">
        {back}
        {data.type !== 'group' && <Face of={data} />}
        <h3 className="min-w-0 flex-1 truncate font-bold">
          {data.person?.profile ? <TextLink to={`/user/${data.person.id}`}>{data.name}</TextLink> : data.name}
          {data.people !== null && (
            <span className="block text-sm font-normal text-muted">
              {data.people} {data.people === 1 ? 'person' : 'people'}
            </span>
          )}
        </h3>
        <Actions data={data} onPick={() => setPicked([])} onDeleted={onDeleted} />
      </header>

      {/* biome-ignore-start lint/a11y/noNoninteractiveTabindex: a keyboard has to reach what scrolls */}
      <div
        ref={log}
        onScroll={onScroll}
        tabIndex={0}
        role="log"
        aria-label="Messages"
        className="relative min-h-0 flex-1 space-y-3 overflow-y-auto bg-sunk p-3 -outline-offset-2 [overflow-anchor:none]"
      >
        {/* biome-ignore-end lint/a11y/noNoninteractiveTabindex: a keyboard has to reach what scrolls */}
        {data.hasOlder && (
          <div className="text-center">
            <Button size="sm" onClick={showOlder}>
              Show older messages
            </Button>
          </div>
        )}
        <Days messages={data.messages} named={data.type === 'group'} picked={picked} onPick={setPicked} />
        {!data.messages.length && (
          <p className="py-8 text-center text-muted">{data.type === 'self' ? 'A place for your own notes, drafts and links. Only you can see it.' : 'No messages yet'}</p>
        )}
      </div>

      <footer className="shrink-0 border-t border-line p-3">
        {picked ? <Picked conversationId={conversationId} messageIds={picked} onDone={() => setPicked(null)} /> : <Foot data={data} onSent={toEnd} />}
      </footer>
    </section>
  )
}

/** Starts at the end and stays there while messages come in, unless the reader has gone up. Then what is being read stays put. */
function useScroll(messages: Message[]) {
  const log = useRef<HTMLDivElement>(null)
  /** For a reader who is further up: the last message, and where it stood. It is still there when others come or go above it or under it. */
  const held = useRef<{ message: HTMLElement; from: number } | null>(null)
  const measure = () => {
    const box = log.current
    if (!box) return
    const message = [...box.querySelectorAll<HTMLElement>('[data-message]')].at(-1)
    const up = box.scrollHeight - box.clientHeight - box.scrollTop >= 40
    held.current = up && message ? { message, from: message.offsetTop - box.scrollTop } : null
  }
  const oldest = messages[0]?.id
  const newest = messages.at(-1)?.id

  useLayoutEffect(() => {
    const box = log.current
    if (!box) return
    if (!held.current) box.scrollTop = box.scrollHeight
    else if (held.current.message.isConnected) box.scrollTop = held.current.message.offsetTop - held.current.from
    measure()
  }, [oldest, newest])

  const toEnd = () => {
    held.current = null
  }
  return { log, toEnd, onScroll: measure }
}

type Picking = { picked: number[] | null; onPick: (messageIds: number[]) => void }

function Days({ messages, ...rest }: { messages: Message[]; named: boolean } & Picking) {
  const { zone } = useClock()
  const dayOf = (moment: string | Date) => forInput(moment, zone).slice(0, 10)
  const names = new Map([
    [dayOf(new Date(Date.now() - 86_400_000)), 'Yesterday'],
    [dayOf(new Date()), 'Today'],
  ])
  return [...Map.groupBy(messages, (message) => dayOf(message.created_at ?? new Date(0)))].map(([day, some]) => (
    <div key={day} className="space-y-2">
      <h4 className="text-center text-sm text-muted">{names.get(day) ?? wholeDate(day)}</h4>
      {some.map((message) => (
        <Bubble key={message.id} message={message} {...rest} />
      ))}
    </div>
  ))
}

function Bubble({ message, named, picked, onPick }: { message: Message /** In a group the name stands above it. */; named: boolean } & Picking) {
  const { zone, clock } = useClock()
  const { id, mine, sender, body, created_at } = message
  const short = body.length > 60 ? `${body.slice(0, 60)}...` : body
  return (
    <div data-message className={cx('flex items-end gap-2', mine && 'justify-end')}>
      {picked && (
        <Checkbox
          label={`Select the message: ${short}`}
          hideLabel
          className="mb-2"
          value={picked.includes(id)}
          onChange={(on) => onPick(on ? [...picked, id] : picked.filter((one) => one !== id))}
        />
      )}
      <div className={cx('max-w-[85%] rounded-2xl px-3 py-2', mine ? 'rounded-ee-sm bg-accent text-accent-foreground' : 'rounded-es-sm border border-line bg-surface text-ink')}>
        {named && !mine ? <p className="text-sm font-bold">{sender}</p> : <span className="sr-only">{mine ? 'You' : sender}:</span>}
        <p className="wrap-anywhere whitespace-pre-wrap">{body}</p>
        {created_at && <p className="text-end text-xs">{showClock(created_at, zone, clock)}</p>}
      </div>
    </div>
  )
}

function Actions({ data, onPick, onDeleted }: { data: Data; onPick: () => void; onDeleted: () => void }) {
  const { id: conversationId, person } = data
  const star = useMutation(trpc.messages.star.mutationOptions(told))
  const mute = useMutation(trpc.messages.mute.mutationOptions(told))
  const clear = useMutation(trpc.messages.clear.mutationOptions(told))
  const add = useMutation(trpc.messages.addContact.mutationOptions(told))
  const remove = useMutation(trpc.messages.removeContact.mutationOptions(told))
  const block = useMutation(trpc.messages.block.mutationOptions(told))
  const unblock = useMutation(trpc.messages.unblock.mutationOptions(told))
  // Nothing can be done with notes that are not there yet.
  if (data.type === 'self' && !data.messages.length) return null
  return (
    <Menu trigger={<Button size="sm" variant="ghost" icon="ellipsis-vertical" aria-label="Conversation actions" />}>
      {person && (
        <>
          {person.profile && <MenuItem to={`/user/${person.id}`}>View profile</MenuItem>}
          {person.relation === 'contact' ? (
            <MenuItem confirm={`Remove ${person.name} from your contacts?`} onSelect={() => remove.mutate({ userId: person.id })}>
              Remove from contacts
            </MenuItem>
          ) : (
            person.relation !== 'sent' && !person.blocked && <MenuItem onSelect={() => add.mutate({ userId: person.id })}>Add to contacts</MenuItem>
          )}
          {person.blocked ? (
            <MenuItem onSelect={() => unblock.mutate({ userId: person.id })}>Unblock user</MenuItem>
          ) : (
            <MenuItem confirm={blockQuestion(person.name)} onSelect={() => block.mutate({ userId: person.id })}>
              Block user
            </MenuItem>
          )}
        </>
      )}
      {data.type !== 'self' && (
        <>
          <MenuItem onSelect={() => mute.mutate({ conversationId, on: !data.muted })}>{data.muted ? 'Unmute conversation' : 'Mute conversation'}</MenuItem>
          <MenuItem onSelect={() => star.mutate({ conversationId, on: !data.starred })}>{data.starred ? 'Unstar conversation' : 'Star conversation'}</MenuItem>
        </>
      )}
      {data.messages.length > 0 && (
        <>
          {data.type !== 'self' && <MenuSeparator />}
          <MenuItem onSelect={onPick}>Select messages</MenuItem>
          <MenuItem danger confirm="Delete this conversation for you? Other people keep their copy." onSelect={() => clear.mutate({ conversationId }, { onSuccess: onDeleted })}>
            Delete conversation
          </MenuItem>
        </>
      )}
    </Menu>
  )
}

function Picked({ conversationId, messageIds, onDone }: { conversationId: number; messageIds: number[]; onDone: () => void }) {
  const remove = useMutation(trpc.messages.deleteMessages.mutationOptions({ ...told, onSuccess: onDone }))
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        size="sm"
        variant="danger"
        busy={remove.isPending}
        disabled={!messageIds.length}
        confirm="Delete the selected messages for you? Other people keep their copy."
        onClick={() => remove.mutate({ conversationId, messageIds })}
      >
        Delete selected messages
      </Button>
      <Button size="sm" onClick={onDone}>
        Cancel
      </Button>
    </div>
  )
}

/** The box to write in, or why there is none and what helps. */
function Foot({ data, onSent }: { data: Data; onSent: () => void }) {
  const { person } = data
  const add = useMutation(trpc.messages.addContact.mutationOptions(told))
  const accept = useMutation(trpc.messages.acceptContact.mutationOptions({ ...told, onSuccess: () => toast('Contact added.', 'success') }))
  const unblock = useMutation(trpc.messages.unblock.mutationOptions(told))
  if (data.canSend) return <Composer key={data.id} conversationId={data.id} enterSends={data.enterSends} onSent={onSent} />
  if (!person) return <p className="text-muted">You cannot write here.</p>
  const who = { userId: person.id }
  if (person.blocked) {
    return (
      <>
        <p className="mb-2">You have blocked this user.</p>
        <Button size="sm" onClick={() => unblock.mutate(who)}>
          Unblock user
        </Button>
      </>
    )
  }
  return (
    <>
      <p className="mb-2">You cannot write to {person.name} now.</p>
      {person.relation === 'none' && person.needsContact && (
        <Button size="sm" onClick={() => add.mutate(who)}>
          Add to contacts
        </Button>
      )}
      {person.relation === 'sent' && <p className="text-sm text-muted">Contact request sent</p>}
      {person.relation === 'received' && (
        <Button size="sm" onClick={() => accept.mutate(who)}>
          Accept and add to contacts
        </Button>
      )}
    </>
  )
}

/** What is half written, by conversation. Another page, the drawer and the full page all go on with it. */
const drafts = new Map<number, string>()

function Composer({ conversationId, enterSends, onSent }: { conversationId: number; enterSends: boolean; onSent: () => void }) {
  const [text, setText] = useState(drafts.get(conversationId) ?? '')
  const [error, setError] = useState<string | null>(null)
  const errorId = useId()
  const write = (next: string) => {
    drafts.set(conversationId, next)
    setText(next)
  }
  const send = useMutation(
    trpc.messages.send.mutationOptions({
      // One after the other, so two that are sent quickly keep their order.
      scope: { id: 'message' },
      onError: (wrong, { body }) => {
        const { fields, message } = failure(wrong)
        setError(fields.body ?? message)
        // Back into the box, with what was typed meanwhile.
        write([body, drafts.get(conversationId)].filter(Boolean).join('\n'))
      },
    }),
  )
  const submit = (event: FormEvent | KeyboardEvent) => {
    event.preventDefault()
    const checked = messageForm.safeParse({ body: text })
    if (!checked.success) {
      // The second of two quick presses finds nothing left to send.
      if (!send.isPending) setError(checked.error.issues[0]?.message ?? null)
      return
    }
    setError(null)
    write('')
    onSent()
    send.mutate({ conversationId, body: checked.data.body })
  }
  return (
    <form onSubmit={submit} className="flex items-end gap-2">
      <div className="min-w-0 flex-1">
        <textarea
          value={text}
          onChange={(event) => write(event.target.value)}
          onKeyDown={(event) => enterSends && event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && submit(event)}
          rows={2}
          maxLength={longestMessage}
          placeholder="Write a message..."
          aria-label="Write a message"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className="control max-h-40 resize-y px-3 py-2"
        />
        <div role="alert">
          <ErrorText id={errorId} className="mt-1">
            {error}
          </ErrorText>
        </div>
      </div>
      <Button type="submit" variant="primary" icon="paper-airplane" aria-label="Send message" title="Send message" />
    </form>
  )
}
