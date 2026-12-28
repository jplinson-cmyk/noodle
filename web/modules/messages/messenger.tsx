import { useQuery } from '@tanstack/react-query'
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router'
import { useNumber } from '../../app/address.ts'
import { Problem } from '../../app/problem.tsx'
import { Button, cx, Load, Loading, PageHeader, useList } from '../../ui/index.ts'
import { Conversation, useConversation } from './conversation.tsx'
import { type At, List, listQuery } from './list.tsx'

/** The conversations and the open one beside each other. A phone shows one of the two. */
export default function Messenger() {
  const id = useNumber('conversation')
  const isOpen = useParams().conversation !== undefined
  const { data, gone, showOlder } = useConversation(id, isOpen)
  const list = useQuery(listQuery)
  const [at, setAt] = useList({ view: 'chats', search: '' })
  const [address] = useSearchParams()
  const navigate = useNavigate()

  const person = address.get('user')
  if (person && !isOpen) return <Navigate to={`/messages/with/${encodeURIComponent(person)}`} replace />
  // Messages are turned off, or this is a conversation of others.
  if (list.isLoadingError) return <Load query={list} whole children={() => null} />
  if (gone) return <Problem failure={gone} />

  const search = address.size ? `?${address}` : ''
  const all = `/messages${search}`
  return (
    <>
      <PageHeader title="Messages" actions={<Button icon="cog-6-tooth" to="/preferences/messaging" aria-label="Message preferences" title="Message preferences" />} />
      <div className="flex h-[70dvh] min-h-96 overflow-hidden rounded-md border border-line bg-surface">
        <div className={cx('relative w-full shrink-0 overflow-y-auto md:w-72 md:border-e md:border-line', isOpen && 'max-md:hidden')}>
          <List at={at as At} onChange={setAt} current={isOpen ? id : null} onOpen={(next) => navigate(`/messages/${next}${search}`)} />
        </div>
        {!isOpen ? (
          <p className="flex flex-1 items-center justify-center p-6 text-center text-muted max-md:hidden">Choose a conversation, or search for a person to write to.</p>
        ) : data ? (
          <Conversation
            data={data}
            showOlder={showOlder}
            onDeleted={() => navigate(all)}
            back={<Button size="sm" variant="ghost" icon="arrow-left" className="md:hidden" to={all} aria-label="Back to all conversations" />}
          />
        ) : (
          <div className="p-6">
            <Loading />
          </div>
        )}
      </div>
    </>
  )
}
