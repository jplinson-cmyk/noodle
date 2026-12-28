import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { type CourseRoleName, courseRoles, enrolmentStates } from '../../../shared/people.ts'
import { trpc } from '../../app/api.ts'
import { Avatar, Badge, Button, Checkbox, cx, Select, TextLink } from '../../ui/index.ts'
import type { Dialog, Participant } from './participants.tsx'
import { Ago, act } from './parts.tsx'

const tones = { active: 'success', suspended: 'warning', not_current: 'neutral' } as const

/** On a phone each row is a card, and each cell names itself. */
const cell = 'max-md:flex max-md:items-center max-md:justify-between max-md:gap-4 max-md:before:font-semibold max-md:before:content-[attr(data-label)]'

export function ParticipantRow({
  person,
  courseId,
  loading,
  ticked,
  onTick,
  changesGroups,
  open,
}: {
  person: Participant
  courseId: number
  loading: boolean
  ticked: boolean
  onTick: (on: boolean) => void
  changesGroups: boolean
  open: (dialog: Dialog) => void
}) {
  const { name, details } = person
  return (
    <tr className={cx('max-md:relative max-md:block', details && details.state !== 'active' && 'text-muted')}>
      {details && (
        <td className="max-md:absolute max-md:end-0 max-md:top-0">
          <Checkbox hideLabel label={`Select ${name}`} disabled={loading} value={ticked} onChange={onTick} />
        </td>
      )}
      <th scope="row" className="max-md:block max-md:pe-12 md:min-w-36">
        <span className="flex items-center gap-3">
          <Avatar name={name} picture={person.picture} />
          <span className="min-w-0 wrap-break-word">
            <TextLink to={`/user/${person.userId}?course=${courseId}`}>{name}</TextLink> {details?.accountSuspended && <Badge tone="warning">Account suspended</Badge>}
          </span>
        </span>
      </th>
      {details && (
        <td data-label="Email address" className={cx(cell, 'max-md:wrap-anywhere')}>
          {details.email}
        </td>
      )}
      <td data-label="Roles" className={cell}>
        <Role person={person} courseId={courseId} />
      </td>
      <td data-label="Groups" className={cell}>
        <span className="inline-flex items-center gap-1 max-md:text-end">
          {person.groups.join(', ') || 'No groups'}
          {changesGroups && <Button size="xs" variant="ghost" icon="pencil" aria-label={`Change the groups of ${name}`} onClick={() => open({ what: 'groups', of: person })} />}
        </span>
      </td>
      {details && (
        <>
          <td data-label="Last access to course" className={cx(cell, 'whitespace-nowrap')}>
            <Ago value={details.lastAccess} never="Never" />
          </td>
          <td data-label="Status" className={cx(cell, 'whitespace-nowrap')}>
            <span className="inline-flex items-center gap-1">
              <Badge tone={tones[details.state]}>{enrolmentStates[details.state]}</Badge>
              {details.roles.length > 0 && (
                <Button size="xs" variant="ghost" icon="cog-6-tooth" aria-label={`Enrolment details of ${name}`} onClick={() => open({ what: 'enrolment', of: person })} />
              )}
            </span>
          </td>
        </>
      )}
    </tr>
  )
}

/** The role, which becomes a list of roles for who may give another one. */
function Role({ person: { id, name, role, details }, courseId }: { person: Participant; courseId: number }) {
  const [editing, setEditing] = useState(false)
  const change = useMutation(trpc.people.changeRole.mutationOptions(act('Role changed.')))
  const choices = details?.roles ?? []
  if (editing) {
    return (
      <Select
        hideLabel
        autoFocus
        size="sm"
        className="min-w-36"
        label={`Role of ${name}`}
        options={choices.map((value) => ({ value, label: courseRoles[value] }))}
        value={role}
        onChange={(chosen: CourseRoleName) => {
          setEditing(false)
          change.mutate({ courseId, id, role: chosen })
        }}
        onBlur={() => setEditing(false)}
        onKeyDown={(event) => event.key === 'Escape' && setEditing(false)}
      />
    )
  }
  return (
    <span className="inline-flex items-center gap-1">
      <Badge>{courseRoles[role]}</Badge>
      {choices.length > 1 && <Button size="xs" variant="ghost" icon="pencil" aria-label={`Change the role of ${name}`} busy={change.isPending} onClick={() => setEditing(true)} />}
    </span>
  )
}
