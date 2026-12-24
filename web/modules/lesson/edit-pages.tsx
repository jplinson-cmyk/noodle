import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { useLocation } from 'react-router'
import { isQuestion, pageTypes } from '../../../shared/lesson.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Alert, Button, Card, EmptyState, ErrorText, Markdown, Menu, MenuItem, Switch, toast, useList } from '../../ui/index.ts'
import { count, LessonPage, useNumber } from './parts.tsx'

type Page = Answer['lesson']['pages']['pages'][number]

/** The list where a teacher builds the lesson. */
export default function EditPages() {
  const activityId = useNumber('activity')
  const pages = useQuery(trpc.lesson.pages.queryOptions({ activityId }))
  return (
    <LessonPage activityId={activityId} query={pages} heading="Edit pages">
      {({ attempted, pages }) => (
        <>
          {attempted && (
            <Alert tone="warning" className="mb-4">
              Students have already taken this lesson. Scores they have do not change when you edit pages.
            </Alert>
          )}
          <Pages activityId={activityId} pages={pages} />
        </>
      )}
    </LessonPage>
  )
}

function Pages({ activityId, pages }: { activityId: number; pages: Page[] }) {
  const [{ expanded }, setList] = useList({ expanded: 0 })
  const { hash } = useLocation()
  const shown = useRef('')
  // After saving, the page that was changed is in sight. A new one comes with the second answer, after the list of before.
  useEffect(() => {
    const target = pages.length && hash !== shown.current && document.getElementById(hash.slice(1))
    if (!target) return
    shown.current = hash
    target.scrollIntoView({ block: 'center' })
  }, [hash, pages])

  const pressed = useRef<string>(null)
  const move = useMutation(trpc.lesson.movePage.mutationOptions())
  const copy = useMutation(trpc.lesson.copyPage.mutationOptions({ onSuccess: () => toast('Page copied.', 'success') }))
  const remove = useMutation(trpc.lesson.deletePage.mutationOptions({ onSuccess: () => toast('Page deleted.', 'success') }))
  const wrong = move.error ?? copy.error ?? remove.error
  // A page that moves in the list loses the focus, and somebody with a keyboard wants to press again.
  useLayoutEffect(() => {
    if (pages.length && pressed.current) document.getElementById(pressed.current)?.focus()
    pressed.current = null
  }, [pages])

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <AddPage activityId={activityId} after={null} label="Add a page at the start" />
        {pages.length > 0 && <Switch label="Show page contents" value={expanded === 1} onChange={(yes: boolean) => setList({ expanded: yes ? 1 : 0 })} />}
      </div>
      <ErrorText className="mb-4">{wrong?.message}</ErrorText>
      {pages.length === 0 && (
        <EmptyState icon="map" title="No pages yet">
          Start with a content page or a question.
        </EmptyState>
      )}

      <ol className="space-y-2">
        {pages.map((page, i) => {
          const { id: pageId, title, type, body } = page
          const step = (by: -1 | 1, atEnd: boolean) => ({
            id: `move-${pageId}-${by}`,
            // Not disabled: that would take the focus away at the top and at the bottom.
            'aria-disabled': atEnd,
            className: 'aria-disabled:opacity-40',
            onClick() {
              if (atEnd || move.isPending) return
              pressed.current = `move-${pageId}-${by}`
              move.mutate({ activityId, pageId, by })
            },
          })
          return (
            <li key={pageId} id={`page-${pageId}`}>
              <Card className="space-y-4">
                <div className="flex flex-wrap items-start gap-3">
                  <div className="min-w-0 flex-1 basis-60">
                    <h3 className="text-xl/6 font-bold wrap-anywhere">{title}</h3>
                    <p className="mt-1 text-sm text-muted">{pageTypes[type]}</p>
                  </div>
                  <div className="flex gap-1">
                    <Button size="sm" variant="ghost" icon="arrow-up" aria-label={`Move ${title} up`} {...step(-1, i === 0)} />
                    <Button size="sm" variant="ghost" icon="arrow-down" aria-label={`Move ${title} down`} {...step(1, i === pages.length - 1)} />
                    <Button size="sm" variant="ghost" icon="pencil" aria-label={`Edit ${title}`} to={`/activities/${activityId}/lesson/pages/${pageId}/edit`} />
                    <Button
                      size="sm"
                      variant="ghost"
                      icon="document-duplicate"
                      aria-label={`Copy ${title}`}
                      disabled={copy.isPending}
                      onClick={() => copy.mutate({ activityId, pageId })}
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      icon="trash"
                      aria-label={`Delete ${title}`}
                      confirm="Delete this page? Jumps to it will lead to the next page instead."
                      onClick={() => remove.mutate({ activityId, pageId })}
                    />
                  </div>
                </div>
                {expanded === 1 && body && <Markdown text={body} />}
                <Answers page={page} />
              </Card>
              <div className="mt-2">
                <AddPage activityId={activityId} after={pageId} label={`Add a page after ${title}`} />
              </div>
            </li>
          )
        })}
      </ol>
    </>
  )
}

/** Where each answer leads. */
const Answers = ({ page: { type, answers } }: { page: Page }) => (
  <ul className="space-y-1 text-sm">
    {answers.map(({ id, text, match, points, leadsTo }, i) => {
      const pair = type === 'matching' && i > 1
      const words = type !== 'matching' ? text : pair ? `${text} = ${match}` : i === 0 ? 'Right answer' : 'Wrong answer'
      return (
        <li key={id} className="flex flex-wrap gap-x-2">
          {words && <span className="wrap-anywhere">{words}</span>}
          {!pair && <span className="wrap-anywhere text-muted">leads to: {leadsTo}</span>}
          {!pair && isQuestion(type) && <span className="text-muted">{count(points, 'point')}</span>}
        </li>
      )
    })}
  </ul>
)

/** after: the page above the new one, or null for the top. */
const AddPage = ({ activityId, after, label }: { activityId: number; after: number | null; label: string }) => (
  <Menu
    align="start"
    trigger={
      <Button size="sm" variant="ghost" icon="plus" aria-label={label}>
        Add a page here
      </Button>
    }
  >
    {Object.entries(pageTypes).map(([type, name]) => (
      <MenuItem key={type} to={`/activities/${activityId}/lesson/pages/create?type=${type}${after === null ? '' : `&after=${after}`}`}>
        {name}
      </MenuItem>
    ))}
  </Menu>
)
