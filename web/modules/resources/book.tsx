import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { movedChapters } from '../../../shared/resources.ts'
import { type Answer, api, queryClient, trpc } from '../../app/api.ts'
import { useCourse } from '../../app/course.tsx'
import { useEditMode } from '../../app/edit-mode.ts'
import { told } from '../../app/failure.ts'
import { Badge, Button, cx, EmptyState, Load, TextLink } from '../../ui/index.ts'
import { Prose } from '../content/parts.tsx'

type BookAnswer = Answer['resources']['book']
type Row = BookAnswer['chapters'][number]

const urlOf = (activityId: number, chapterId: number) => `/activities/${activityId}?chapter=${chapterId}`
export const numberOf = (numbering: string, { number }: { number: string | null }) => (numbering === 'numbers' && number ? `${number} ` : '')

export default function Book({ activityId, courseId }: { activityId: number; courseId: number }) {
  const asked = useSearchParams()[0].get('chapter') ?? ''
  const chapterId = /^\d{1,15}$/.test(asked) ? Number(asked) : null
  const book = useQuery(trpc.resources.book.queryOptions({ activityId, chapterId }, { placeholderData: keepPreviousData }))
  const canEdit = useCourse(courseId).data?.canEdit ?? false
  const editing = useEditMode() && canEdit
  useFinished(activityId, book.isPlaceholderData ? undefined : book.data)
  const start = useStart(book.data?.current?.id)

  return (
    <Load query={book}>
      {({ numbering, custom_titles, chapters, current }) => {
        const at = chapters.findIndex((chapter) => chapter.id === current?.id)
        const [row, previous, next] = [chapters[at], chapters[at - 1], chapters[at + 1]]
        if (!row || !current) {
          return (
            <EmptyState
              icon="book-open"
              title="This book has no chapters yet"
              actions={
                canEdit && (
                  <Button variant="primary" to={`/activities/${activityId}/chapters/create`}>
                    Add chapter
                  </Button>
                )
              }
            />
          )
        }
        return (
          <div className="grid items-start gap-6 md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
            <Contents key={current.id} activityId={activityId} numbering={numbering} chapters={chapters} current={row} editing={editing} />
            <article ref={start} tabIndex={-1} className="min-w-0 scroll-mt-20 space-y-6 outline-none">
              {row.hidden && <Badge icon="eye-slash">Hidden from students</Badge>}
              {!custom_titles && (
                <h2 className="text-2xl/7 font-bold wrap-anywhere">
                  {numberOf(numbering, row)}
                  {row.title}
                </h2>
              )}
              <Prose courseId={courseId} text={current.body} />
              {(previous || next) && (
                <nav aria-label="Chapters" className="flex flex-wrap justify-between gap-3 border-t border-line pt-4">
                  {previous && <Neighbour to={urlOf(activityId, previous.id)} rel="prev" title={previous.title} />}
                  {next && <Neighbour to={urlOf(activityId, next.id)} rel="next" title={next.title} />}
                </nav>
              )}
            </article>
          </div>
        )
      }}
    </Load>
  )
}

/** Tells the server once that the last chapter is read, for the rule "Reach the last chapter". */
function useFinished(activityId: number, book: BookAnswer | undefined) {
  const chapterId = book?.finishes ? book.current?.id : undefined
  useEffect(() => {
    if (chapterId === undefined) return
    // When it fails, "To do" stays on the page, and the next visit counts.
    api.resources.finishBook.mutate({ activityId, chapterId }).then(
      () => void queryClient.invalidateQueries(),
      () => {},
    )
  }, [activityId, chapterId])
}

/** Another chapter is read from its start, as a new page would be. */
function useStart(chapterId: number | undefined) {
  const article = useRef<HTMLElement>(null)
  const before = useRef(chapterId)
  useEffect(() => {
    if (before.current !== undefined && before.current !== chapterId) {
      article.current?.focus({ preventScroll: true })
      article.current?.scrollIntoView()
    }
    before.current = chapterId
  }, [chapterId])
  return article
}

const Neighbour = ({ to, rel, title }: { to: string; rel: 'prev' | 'next'; title: string }) => (
  <Link to={to} rel={rel} className={cx('max-w-full min-w-0 rounded-sm text-accent-content hover:underline', rel === 'next' && 'ms-auto text-end')}>
    <span className="block text-sm text-muted">{rel === 'next' ? 'Next' : 'Previous'}</span>
    <span className="wrap-anywhere">{title}</span>
  </Link>
)

type ContentsProps = { activityId: number; numbering: string; chapters: Row[]; current: Row; editing: boolean }

/** Open beside the text on a wide screen, closed above it on a phone. */
function Contents({ activityId, numbering, chapters, current, editing }: ContentsProps) {
  const [wide] = useState(() => matchMedia('(min-width: 48rem)').matches)
  const print = `/activities/${activityId}/print`
  return (
    <details open={wide || editing} className="min-w-0 rounded-md border border-line bg-surface p-4">
      <summary className="cursor-pointer rounded-sm font-bold">Table of contents</summary>
      <nav aria-label="Table of contents" className="mt-3">
        <ul className="space-y-1">
          {chapters.map((chapter) => (
            <li key={chapter.id} className={cx(chapter.is_subchapter && numbering !== 'none' && 'ps-5')}>
              <Link
                to={urlOf(activityId, chapter.id)}
                aria-current={chapter.id === current.id ? 'page' : undefined}
                className={cx(
                  'block rounded-sm py-0.5 wrap-anywhere hover:underline',
                  chapter.id === current.id ? 'font-bold text-ink' : chapter.hidden ? 'text-muted' : 'text-accent-content',
                )}
              >
                {numberOf(numbering, chapter)}
                {numbering === 'bullets' && <span aria-hidden="true">&bull; </span>}
                {chapter.title}
                {chapter.hidden && <span className="text-sm font-normal"> (hidden from students)</span>}
              </Link>
              {editing && <ChapterTools activityId={activityId} chapters={chapters} chapter={chapter} currentId={current.id} />}
            </li>
          ))}
        </ul>
      </nav>
      <div className="mt-4 flex flex-col items-start gap-1 border-t border-line pt-3 text-sm">
        <TextLink to={print} newTab>
          Print book
        </TextLink>
        {!current.hidden && (
          <TextLink to={`${print}?chapter=${current.id}`} newTab>
            Print this chapter
          </TextLink>
        )}
      </div>
    </details>
  )
}

function ChapterTools({
  activityId,
  chapters,
  chapter: { id: chapterId, title, own, is_subchapter },
  currentId,
}: {
  activityId: number
  chapters: Row[]
  chapter: Row
  currentId: number
}) {
  const navigate = useNavigate()
  const move = useMutation(trpc.resources.moveChapter.mutationOptions(told))
  const hide = useMutation(trpc.resources.hideChapter.mutationOptions(told))
  const remove = useMutation(
    trpc.resources.deleteChapter.mutationOptions({ ...told, onSuccess: (gone) => gone.includes(currentId) && navigate(`/activities/${activityId}`, { replace: true }) }),
  )
  const at = { activityId, chapterId }
  const chapterUrl = `/activities/${activityId}/chapters`
  const look = { size: 'sm', variant: 'ghost' } as const
  const step = (way: -1 | 1) => ({ ...look, disabled: move.isPending || movedChapters(chapters, chapterId, way) === null, onClick: () => move.mutate({ ...at, step: way }) })
  return (
    <fieldset aria-label={`Actions for ${title}`} className="-ms-2 flex flex-wrap">
      <Button {...step(-1)} icon="arrow-up" aria-label={`Move ${title} up`} />
      <Button {...step(1)} icon="arrow-down" aria-label={`Move ${title} down`} />
      <Button {...look} icon="pencil" to={`${chapterUrl}/${chapterId}/edit`} aria-label={`Edit ${title}`} />
      <Button
        {...look}
        icon={own ? 'eye-slash' : 'eye'}
        disabled={hide.isPending}
        onClick={() => hide.mutate({ ...at, hidden: !own })}
        aria-label={`${own ? 'Show' : 'Hide'} ${title}`}
      />
      <Button
        {...look}
        icon="trash"
        confirm={is_subchapter ? 'Delete this subchapter? This cannot be undone.' : 'Delete this chapter and its subchapters? This cannot be undone.'}
        onClick={() => remove.mutate(at)}
        aria-label={`Delete ${title}`}
      />
      <Button {...look} icon="plus" to={`${chapterUrl}/create?after=${chapterId}`} aria-label={`Add a chapter after ${title}`} />
    </fieldset>
  )
}
