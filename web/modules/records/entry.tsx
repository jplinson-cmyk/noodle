import { useMutation } from '@tanstack/react-query'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { dayIn, isSeveral, keyOf, markPlaces, openPlaces, placeIn, type RecordField, severalIn } from '../../../shared/records.ts'
import { isWebAddress } from '../../../shared/resources.ts'
import { showDay } from '../../../shared/time.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Avatar, Badge, Button, Card, Markdown, Menu, MenuItem, TextLink, Time } from '../../ui/index.ts'
import { act } from './parts.tsx'

export type Entry = Answer['records']['list']['entries'][number]
type Page = Pick<Answer['records']['list'], 'fields' | 'staff' | 'needsApproval' | 'allowsComments' | 'template'>

/** One entry, in the list and alone. onRemoved: where to go when this was the whole page. */
export function EntryCard({ activityId, page, entry, single = false, onRemoved }: { activityId: number; page: Page; entry: Entry; single?: boolean; onRemoved?: () => void }) {
  const { fields, staff, needsApproval, allowsComments, template } = page
  const { id, author, isApproved, canChange } = entry
  const approve = useMutation(trpc.records.approve.mutationOptions(act(({ on }: { on: boolean }) => (on ? 'Entry approved.' : 'Approval undone.'))))
  const remove = useMutation(trpc.records.remove.mutationOptions(act('Entry deleted.')))
  const address = `/activities/${activityId}/database/entries/${id}`

  return (
    <Card>
      <div className="mb-4 flex items-start gap-3">
        <Avatar {...author} size={40} />
        <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-3 gap-y-1">
          <div className="min-w-0 grow basis-40">
            <p className="font-semibold wrap-anywhere text-ink">{author.name}</p>
            <p className="text-sm text-muted">
              <Time value={entry.created_at} />
              {entry.changed_at && (
                <>
                  {' '}
                  <span aria-hidden="true">&middot;</span> Changed <Time value={entry.changed_at} />
                </>
              )}
            </p>
          </div>
          {needsApproval && !isApproved && <Badge tone="warning">Waiting for approval</Badge>}
        </div>
        {(canChange || !single) && (
          <Menu trigger={<Button size="sm" variant="ghost" icon="ellipsis-vertical" aria-label={`Actions for the entry of ${author.name}`} />}>
            {!single && (
              <MenuItem icon="eye" to={address}>
                Show more
              </MenuItem>
            )}
            {canChange && (
              <MenuItem icon="pencil" to={`${address}/edit`}>
                Edit
              </MenuItem>
            )}
            {staff && needsApproval && (
              <MenuItem icon={isApproved ? 'x-circle' : 'check-circle'} onSelect={() => approve.mutate({ activityId, ids: [id], on: !isApproved })}>
                {isApproved ? 'Undo approval' : 'Approve'}
              </MenuItem>
            )}
            {canChange && (
              <MenuItem icon="trash" danger confirm="Delete this entry?" onSelect={() => remove.mutate({ activityId, ids: [id] }, { onSuccess: onRemoved })}>
                Delete
              </MenuItem>
            )}
          </Menu>
        )}
      </div>

      {template === null ? (
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[minmax(8rem,14rem)_1fr]">
          {fields.map((field) => (
            <div key={field.id} className="contents">
              <dt className="font-semibold wrap-anywhere text-ink max-sm:-mb-2">{field.name}</dt>
              <dd className="min-w-0">
                <AnswerView field={field} fields={fields} entry={entry} />
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <Arranged template={template} fields={fields} entry={entry} />
      )}

      {!single && allowsComments && (
        <p className="mt-4 text-sm">
          <TextLink to={`${address}#comments`}>Comments ({entry.comments})</TextLink>
        </p>
      )}
    </Card>
  )
}

const link = 'underline underline-offset-4 wrap-anywhere'

/** One answer. fields: all of them, for a word about a picture. */
function AnswerView({ field, fields, entry }: { field: RecordField; fields: RecordField[]; entry: Entry }) {
  const value = entry.answers[keyOf(field)]
  const file = entry.files[keyOf(field)]
  if (file && field.type === 'picture') {
    // The name of a photo is seldom more than a number. The first short text is mostly the title of the entry.
    const title = fields.map((one) => (one.type === 'text' ? entry.answers[keyOf(one)] : undefined)).find(Boolean)
    return (
      <a href={file.url} target="_blank" rel="noopener" className="inline-block">
        <img src={file.url} alt={`${field.name}: ${title ?? file.name.replace(/\.[^.]*$/, '')}`} loading="lazy" className="max-h-72 max-w-full rounded-md" />
      </a>
    )
  }
  if (file) {
    return (
      <TextLink href={file.url} newTab className={link}>
        {file.name} ({file.size})
      </TextLink>
    )
  }
  if (value === undefined) return <span className="text-muted">&ndash;</span>
  if (field.type === 'textarea') return <Markdown text={value} />
  // A day has no zone. <Time> would take it as midnight in Greenwich and show the day before west of it.
  const day = field.type === 'date' ? dayIn(value) : null
  if (day) return <time dateTime={day}>{showDay(day, 'UTC')}</time>
  if (field.type === 'url' && isWebAddress(value)) {
    return (
      <a href={value} target="_blank" rel="noopener noreferrer nofollow" className={`text-accent-content ${link}`}>
        {value}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    )
  }
  const place = field.type === 'location' ? placeIn(value) : null
  if (place) {
    return (
      <a href={`https://www.openstreetmap.org/?mlat=${place[0]}&mlon=${place[1]}`} target="_blank" rel="noopener noreferrer" className={`text-accent-content ${link}`}>
        {value}
        <span className="sr-only"> (map, opens in a new tab)</span>
      </a>
    )
  }
  return <span className="wrap-anywhere">{isSeveral(field) ? severalIn(value).join(', ') : value}</span>
}

/** The teacher's own layout. Markdown makes the page with an empty place for each answer, and the answers are drawn into those. */
export function Arranged({ template, fields, entry }: { template: string; fields: RecordField[]; entry: Entry }) {
  const text = useMemo(() => markPlaces(template, fields), [template, fields])
  const frame = useRef<HTMLDivElement>(null)
  const [places, setPlaces] = useState<HTMLElement[]>([])
  useLayoutEffect(() => setPlaces([...(frame.current?.querySelectorAll<HTMLElement>('[data-answer]') ?? [])]), [text])

  const answer = (key = '') => {
    if (key === 'author') return entry.author.name
    if (key === 'added') return <Time value={entry.created_at} />
    if (key === 'changed') return <Time value={entry.changed_at ?? entry.created_at} />
    const field = fields.find((one) => keyOf(one) === key)
    return field && <AnswerView field={field} fields={fields} entry={entry} />
  }
  return (
    <div ref={frame}>
      <Markdown text={text} change={openPlaces} />
      {places.map((place, index) => createPortal(answer(place.dataset.answer), place, `${index}`))}
    </div>
  )
}
