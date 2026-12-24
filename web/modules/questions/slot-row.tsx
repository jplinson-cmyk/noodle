import { useMutation } from '@tanstack/react-query'
import { type RefObject, useEffect } from 'react'
import { questionTypes } from '../../../shared/questions.ts'
import { markField } from '../../../shared/questions-pages.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Badge, Button, Checkbox, Form, Icon, Input, Menu, MenuItem, Select, SortableItem, TextLink, useForm } from '../../ui/index.ts'
import { formSays, says, useSavedAtOnce } from './parts.tsx'

export type Section = Answer['questions']['contents']['show']['sections'][number]
export type Slot = Section['slots'][number]

/** One question of the quiz, on the page "Questions". */
export function SlotRow({
  activityId,
  courseId,
  slot,
  place,
  last,
  canBreak,
  pressed,
  tick,
  changeRandom,
  remove,
}: {
  activityId: number
  courseId: number
  slot: Slot
  /** Among the questions of its page, from 0. */
  place: number
  last: boolean
  canBreak: boolean
  /** The button that gets the focus back when the list has changed. */
  pressed: RefObject<string | null>
  /** Null: nobody is selecting. */
  tick: { value: boolean; onChange: (yes: boolean) => void } | null
  changeRandom: () => void
  remove: () => void
}) {
  const { id, question, random, number, position, page, version, versions } = slot
  const name = random ? `Random (${random.category})` : (question?.name ?? '')
  const spoken = number === null ? name : `question ${number}`
  const type = questionTypes[question?.type ?? 'description']
  const at = { activityId, slotId: id }
  const questionUrl = `/courses/${courseId}/questions/${question?.id}`

  const { mutate: pin } = useMutation(trpc.questions.contents.useVersion.mutationOptions(says))
  const { mutate: move, isPending: moving } = useMutation(trpc.questions.contents.move.mutationOptions(says))
  const { mutate: changeBreak } = useMutation(trpc.questions.contents.changeBreak.mutationOptions(says))
  const { mutate: remark } = useMutation(trpc.questions.contents.remark.mutationOptions(says))

  const pinned = useSavedAtOnce(version, (version, options) => pin({ ...at, version }, options))

  const step = (by: -1 | 1, atEnd: boolean) => (
    <Button
      size="sm"
      variant="ghost"
      id={`move-${id}-${by}`}
      icon={by < 0 ? 'arrow-up' : 'arrow-down'}
      aria-label={`Move ${spoken} ${by < 0 ? 'up' : 'down'}`}
      // Not disabled: that would take the focus away at the top and at the bottom.
      aria-disabled={atEnd}
      className="aria-disabled:opacity-40"
      onClick={() => {
        if (atEnd || moving) return
        pressed.current = `move-${id}-${by}`
        move({ ...at, by })
      }}
    />
  )
  return (
    <SortableItem id={id} index={place} group={page} label={spoken} className="rounded-md border border-line bg-surface">
      {(handle) => (
        <>
          {canBreak && (
            <div className="flex justify-center border-b border-dashed border-line">
              <button
                type="button"
                id={`break-${id}`}
                onClick={() => {
                  pressed.current = `break-${id}`
                  changeBreak(at)
                }}
                className="min-h-6 px-2 text-xs text-muted hover:text-ink hover:underline"
              >
                {place === 0 ? 'Remove page break' : 'Add page break'}
                <span className="sr-only"> above {spoken}</span>
              </button>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-2 py-2">
            {tick && <Checkbox label={`Select ${spoken}`} hideLabel {...tick} />}
            <span className="max-sm:hidden">{handle}</span>
            <span className="min-w-7 rounded-sm bg-sunk-strong px-2 py-1 text-center text-sm font-semibold">
              {number ?? (
                <>
                  <span aria-hidden="true">i</span>
                  <span className="sr-only">Information</span>
                </>
              )}
            </span>
            <Icon name={random ? 'arrow-path-rounded-square' : type.icon} size={20} className="shrink-0 text-muted" />
            <div className="min-w-40 flex-1 wrap-anywhere">
              {random && (
                <>
                  <span className="font-medium">{name}</span>
                  <span className="block text-sm text-muted">
                    {random.subcategories ? 'Subcategories included.' : 'Subcategories not included.'} {random.tags.length > 0 && `Tags: ${random.tags.join(', ')}. `}
                    <TextLink to={`/courses/${courseId}/questions?category=${random.category_id}`}>See the questions</TextLink>
                  </span>
                </>
              )}
              {question && (
                <>
                  <TextLink to={`${questionUrl}/edit?quiz=${activityId}`} className="font-medium">
                    {name}
                  </TextLink>
                  <span className="block text-sm text-muted">
                    <span className="sr-only">{type.label}.</span> {question.text} {question.draft && <Badge tone="warning">Draft</Badge>}{' '}
                    {question.deleted && <Badge tone="warning">Deleted from the bank</Badge>}
                  </span>
                </>
              )}
            </div>
            {question && (
              <Select
                label={`Version of ${spoken}`}
                hideLabel
                size="sm"
                empty="Always latest"
                options={versions.map((one, index) => ({ value: one, label: `v:${one}${index === 0 ? ' (latest)' : ''}` }))}
                {...pinned}
              />
            )}
            {number !== null && <Mark activityId={activityId} slotId={id} mark={slot.mark} label={`Mark for ${spoken}`} />}
            <div className="flex items-center">
              {step(-1, position === 1)}
              {step(1, last)}
              <Menu trigger={<Button size="sm" variant="ghost" icon="ellipsis-vertical" aria-label={`Actions for ${spoken}`} />}>
                {random && (
                  <MenuItem icon="pencil-square" onSelect={changeRandom}>
                    Edit random question
                  </MenuItem>
                )}
                {question && (
                  <>
                    <MenuItem icon="pencil-square" to={`${questionUrl}/edit?quiz=${activityId}`}>
                      Edit question
                    </MenuItem>
                    <MenuItem icon="magnifying-glass" to={`${questionUrl}/preview`} newTab>
                      Preview in a new tab
                    </MenuItem>
                  </>
                )}
                {question?.used && (
                  <MenuItem
                    icon="arrow-path"
                    confirm="Apply the current right answer to every attempt at this question in this quiz, and work out the scores again?"
                    onSelect={() => remark(at)}
                  >
                    Re-mark attempts
                  </MenuItem>
                )}
              </Menu>
              <Button
                size="sm"
                variant="ghost"
                icon="trash"
                aria-label={`Delete ${spoken}`}
                confirm="Remove this question from the quiz? It stays in the question bank."
                onClick={remove}
              />
            </div>
          </div>
        </>
      )}
    </SortableItem>
  )
}

/** Saved when one leaves the field or presses Enter. */
function Mark({ activityId, slotId, mark, label }: { activityId: number; slotId: number; mark: number; label: string }) {
  const form = useForm(markField, trpc.questions.contents.saveMark.mutationOptions(formSays), { values: { mark }, input: (values) => ({ activityId, slotId, ...values }) })
  // Only another mark from the server replaces what is typed.
  useEffect(() => form.reset({ mark }), [mark])
  const save = async () => form.values.mark !== mark && form.submit()
  return (
    <Form form={{ ...form, submit: save }} className="max-w-48">
      <Input type="number" min={0} step="any" size="sm" inputClass="w-20" label={label} hideLabel {...form.field('mark')} onBlur={save} />
    </Form>
  )
}
