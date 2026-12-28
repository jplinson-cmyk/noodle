import { useState } from 'react'
import { Button, Loading } from '../../ui/index.ts'
import { Conversation, useConversation } from './conversation.tsx'
import { type At, List } from './list.tsx'

/** The same as the page, one pane at a time. */
export default function Drawer({ conversationId, onOpen }: { conversationId: number | null; onOpen: (id: number | null) => void }) {
  const [at, setAt] = useState<At>({ view: 'chats', search: '' })
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 shrink-0 items-center gap-1 border-b border-line ps-4 pe-12">
        <h2 className="flex-1 text-xl/6 font-bold">Messages</h2>
        <Button
          size="sm"
          variant="ghost"
          icon="arrows-pointing-out"
          to={conversationId ? `/messages/${conversationId}` : '/messages'}
          aria-label="Open the full page"
          title="See all"
        />
        <Button size="sm" variant="ghost" icon="cog-6-tooth" to="/preferences/messaging" aria-label="Message preferences" title="Message preferences" />
      </div>
      {conversationId ? (
        <Opened key={conversationId} id={conversationId} onLeave={() => onOpen(null)} />
      ) : (
        <div className="relative min-h-0 flex-1 overflow-y-auto">
          <List at={at} onChange={(now) => setAt({ ...at, ...now })} current={null} onOpen={onOpen} />
        </div>
      )}
    </div>
  )
}

function Opened({ id, onLeave }: { id: number; onLeave: () => void }) {
  const { data, gone, showOlder } = useConversation(id)
  if (gone) {
    return (
      <div role="alert" className="space-y-3 p-4">
        <p>{gone.message}</p>
        <Button onClick={onLeave}>Back to all conversations</Button>
      </div>
    )
  }
  if (!data) return <Loading />
  return (
    <Conversation
      data={data}
      showOlder={showOlder}
      onDeleted={onLeave}
      back={<Button size="sm" variant="ghost" icon="arrow-left" onClick={onLeave} aria-label="Back to all conversations" />}
    />
  )
}
