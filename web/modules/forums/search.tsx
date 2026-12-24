import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { countWords } from '../../../shared/forums.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { Button, Input, TextLink, useList } from '../../ui/index.ts'
import { By } from './parts.tsx'

export default function SearchForum() {
  const activityId = useNumber('activity')
  const [{ search }, setList] = useList({ search: '' })
  const [words, setWords] = useState(search)
  const found = useQuery(trpc.forums.search.queryOptions({ activityId, words: search }, { placeholderData: keepPreviousData }))
  return (
    <ActivityPage activityId={activityId} query={found} heading="Search forum">
      {(posts) => (
        <>
          <search>
            <form
              className="mb-6 flex max-w-lg items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                setList({ search: words.trim() })
              }}
            >
              <Input type="search" maxLength={100} label="Words" className="flex-1" value={words} onChange={setWords} />
              <Button type="submit" variant="primary" busy={found.isFetching}>
                Search
              </Button>
            </form>
          </search>
          {search.trim() !== '' && (
            <>
              <p role="status" className="mb-4 text-muted">
                {posts.length === 0 ? 'No messages found' : `${countWords(posts.length, 'message')} found`}
              </p>
              <ul className="space-y-4">
                {posts.map((post) => (
                  <li key={post.id} className="rounded-md border border-line bg-surface p-4">
                    <TextLink to={`/discussions/${post.discussion_id}#post-${post.id}`} className="font-bold wrap-anywhere">
                      {post.heading}
                    </TextLink>
                    <p className="text-sm text-muted">
                      <By name={post.author.name} at={post.created_at} />
                    </p>
                    <p className="mt-2 wrap-anywhere">
                      {/* Every second piece is one of the words. */}
                      {post.excerpt.map((piece, i) => (i % 2 === 1 ? <mark key={i}>{piece}</mark> : piece))}
                    </p>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </ActivityPage>
  )
}
