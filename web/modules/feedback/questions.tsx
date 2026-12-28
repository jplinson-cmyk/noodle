import { useMutation, useQuery } from '@tanstack/react-query'
import { useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { type ItemType, itemTypes, numbersOf } from '../../../shared/feedback.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { failure } from '../../app/failure.ts'
import { Alert, Button, Card, EmptyState, ErrorText, Menu, MenuItem, toast } from '../../ui/index.ts'
import { ItemEditor } from './item-editor.tsx'
import { Question } from './parts.tsx'

type Data = Answer['feedback']['questions']

/** The list where a teacher makes the survey. */
export default function EditQuestions() {
  const activityId = useNumber('activity')
  const questions = useQuery(trpc.feedback.questions.queryOptions({ activityId }))
  return (
    <ActivityPage activityId={activityId} query={questions} heading="Questions">
      {(data) => <Editor activityId={activityId} {...data} />}
    </ActivityPage>
  )
}

const focus = (id: string) => document.getElementById(id)?.focus()

function Editor({ activityId, answered, numbered, items }: Data & { activityId: number }) {
  /** The form that is open: for a question of the list, or a new one. */
  const [open, setOpen] = useState<{ type: ItemType; itemId: number | null } | null>(null)
  const [moved, setMoved] = useState('')
  const pressed = useRef<string>(null)
  const numbers = numbersOf(items)

  const addBreak = useMutation(trpc.feedback.addPageBreak.mutationOptions({ onSuccess: () => toast('Page break added.', 'success') }))
  const move = useMutation(trpc.feedback.moveItem.mutationOptions({ onSuccess: ({ place, of }) => setMoved(`Moved to place ${place} of ${of}.`) }))
  const remove = useMutation(
    trpc.feedback.deleteItem.mutationOptions({
      onSuccess() {
        toast('Deleted.', 'success')
        focus('add-question')
      },
    }),
  )
  const wrong = addBreak.error ?? move.error ?? remove.error
  // A question that moves in the list loses the focus, and somebody with a keyboard wants to press again.
  useLayoutEffect(() => {
    if (items.length && pressed.current) focus(pressed.current)
    pressed.current = null
  }, [items])

  const add = (type: ItemType) => {
    if (type === 'page_break') return addBreak.mutate({ activityId })
    addBreak.reset()
    // Later, because a menu that closes puts the focus back on its button.
    setTimeout(() => setOpen({ type, itemId: null }))
  }
  const close = () => {
    flushSync(() => setOpen(null))
    focus(open?.itemId ? `edit-${open.itemId}` : 'add-question')
  }

  return (
    <>
      {answered && (
        <Alert tone="warning" className="mb-4">
          People have already answered. Their answers are kept, so change the wording only if the meaning stays the same.
        </Alert>
      )}
      <p role="status" className="sr-only">
        {moved}
      </p>
      <div className="mb-4 flex flex-wrap gap-2">
        <Menu
          align="start"
          trigger={
            <Button variant="primary" iconEnd="chevron-down" id="add-question">
              Add question
            </Button>
          }
        >
          {(Object.keys(itemTypes) as ItemType[]).map((type) => (
            <MenuItem key={type} onSelect={() => add(type)}>
              {itemTypes[type]}
            </MenuItem>
          ))}
        </Menu>
        {items.length > 0 && <Button to={`/activities/${activityId}/feedback/answer`}>Preview questions</Button>}
      </div>
      <ErrorText className="mb-4">{wrong && (Object.values(failure(wrong).fields)[0] ?? failure(wrong).message)}</ErrorText>

      {open?.itemId === null && (
        <div className="mb-4">
          <ItemEditor key={open.type} activityId={activityId} type={open.type} onClose={close} />
        </div>
      )}
      {items.length === 0 && !open && (
        <EmptyState icon="megaphone" title="No questions yet">
          Use "Add question", or start from a template.
        </EmptyState>
      )}

      <ol className="space-y-3">
        {items.map((item, i) => {
          const { id: itemId, type, label } = item
          const step = (by: -1 | 1, atEnd: boolean) => ({
            id: `move-${itemId}-${by}`,
            // Not disabled: that would take the focus away at the top and at the bottom.
            'aria-disabled': atEnd,
            className: 'aria-disabled:opacity-40',
            onClick() {
              if (atEnd || move.isPending) return
              pressed.current = `move-${itemId}-${by}`
              move.mutate({ activityId, itemId, by })
            },
          })
          return (
            <li key={itemId}>
              {open?.itemId === itemId ? (
                <ItemEditor activityId={activityId} type={type} item={item} onClose={close} />
              ) : (
                <Card className="flex flex-wrap items-start gap-3">
                  <div className="min-w-0 flex-1 basis-60">
                    {label && <p className="mb-1 text-sm wrap-anywhere text-muted">({label})</p>}
                    <Question item={item} number={numbered ? numbers.get(itemId) : undefined} />
                  </div>
                  <div className="flex gap-1">
                    <Button size="sm" variant="ghost" icon="arrow-up" aria-label={`Move item ${i + 1} up`} {...step(-1, i === 0)} />
                    <Button size="sm" variant="ghost" icon="arrow-down" aria-label={`Move item ${i + 1} down`} {...step(1, i === items.length - 1)} />
                    {type !== 'page_break' && (
                      <Button size="sm" variant="ghost" icon="pencil" id={`edit-${itemId}`} aria-label={`Edit item ${i + 1}`} onClick={() => setOpen({ type, itemId })} />
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      icon="trash"
                      aria-label={`Delete item ${i + 1}`}
                      confirm={answered ? 'Delete this item? It also disappears from the analysis.' : 'Delete this item?'}
                      onClick={() => remove.mutate({ activityId, itemId })}
                    />
                  </div>
                </Card>
              )}
            </li>
          )
        })}
      </ol>
    </>
  )
}
