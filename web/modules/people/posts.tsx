import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { EmptyState, Load, Markdown, PageHeader, Pagination, TextLink, Time, useList } from '../../ui/index.ts'
import { courseInAddress, InCourse } from './parts.tsx'

/** What one person wrote in the forums, as far as the reader could read it there. */
export default function Posts() {
  const id = useNumber('user')
  const courseId = courseInAddress(useSearchParams()[0])
  const [{ starts, page }] = useList({ starts: 0, page: 1 })
  const query = useQuery(trpc.people.posts.queryOptions({ id, courseId, starts: starts === 1, page: Math.max(1, page) }))
  const title = starts === 1 ? 'Forum discussions' : 'Forum posts'
  return (
    <Load query={query} whole>
      {({ name, perPage, total, posts }) => (
        <>
          {courseId && <InCourse courseId={courseId} />}
          <PageHeader title={title} tabTitle={`${name}: ${title}`} breadcrumbs={[{ label: name, to: `/user/${id}${courseId ? `?course=${courseId}` : ''}` }, { label: title }]} />
          {posts.length === 0 ? (
            <EmptyState icon="chat-bubble-left-right" title="Nothing here that you can read" />
          ) : (
            <ul className="flex flex-col gap-4">
              {posts.map((post) => (
                <li key={post.id} className="rounded-md border border-line bg-surface p-4">
                  <h2 className="font-bold wrap-anywhere">
                    <TextLink to={`/discussions/${post.discussion_id}#post-${post.id}`}>{post.heading}</TextLink>
                  </h2>
                  <p className="text-sm wrap-anywhere text-muted">
                    {post.course} / {post.activity}, <Time value={post.created_at} />
                  </p>
                  <Markdown text={post.body} className="mt-2" />
                </li>
              ))}
            </ul>
          )}
          <Pagination page={Math.max(1, page)} perPage={perPage} total={total} />
        </>
      )}
    </Load>
  )
}
