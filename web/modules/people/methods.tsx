import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { enrolmentMethods, type MethodKey, type MethodType } from '../../../shared/people.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { useFrame } from '../../app/frame.tsx'
import { Badge, Button, cx, Load, Modal, Table } from '../../ui/index.ts'
import { MethodForm } from './method-form.tsx'
import { act, CourseHeader } from './parts.tsx'

type Method = Answer['people']['methods']['methods'][number]
/** key: null for a new cohort. */
type Open = { key: MethodKey | null; type: MethodType }

/** The ways into a course: by hand, as a guest, with a key, through a cohort. */
export default function Methods() {
  const courseId = useNumber('course')
  const query = useQuery(trpc.people.methods.queryOptions({ courseId }))
  useFrame({ courseId: query.data && courseId })
  const [open, setOpen] = useState<Open | null>(null)
  const close = () => setOpen(null)
  return (
    <Load query={query} whole>
      {({ course, methods, guestsAllowed, cohorts, groups, roles }) => (
        <>
          <CourseHeader course={course} title="Enrolment methods" within={[{ label: 'Participants', to: `/courses/${courseId}/participants` }]} />
          <Table
            label="Enrolment methods"
            rows
            head={
              <tr className="max-md:sr-only">
                <th scope="col">Name</th>
                <th scope="col">Users</th>
                <th scope="col">Up/Down</th>
                <th scope="col">Edit</th>
              </tr>
            }
          >
            {methods.map((method, place) => (
              <MethodRow
                key={method.key}
                method={method}
                courseId={courseId}
                guestsAllowed={guestsAllowed}
                first={place === 0}
                last={place === methods.length - 1}
                open={() => setOpen({ key: method.key, type: method.type })}
              />
            ))}
          </Table>
          {cohorts.length > 0 && (
            <Button className="mt-4" onClick={() => setOpen({ key: null, type: 'cohort' })}>
              Add cohort sync
            </Button>
          )}
          <Modal title={open ? enrolmentMethods[open.type] : ''} size="lg" open={open !== null} onOpenChange={close}>
            {open && <MethodForm courseId={courseId} methodKey={open.key} cohorts={cohorts} groups={groups} roles={roles} close={close} />}
          </Modal>
        </>
      )}
    </Load>
  )
}

const switched = ({ on }: { on: boolean }) => (on ? 'Method switched on.' : 'Method switched off. Its people stay listed, but cannot open the course.')

function MethodRow({
  method: { key, type, name, enabled, people, mayChange },
  courseId,
  guestsAllowed,
  first,
  last,
  open,
}: {
  method: Method
  courseId: number
  guestsAllowed: boolean
  first: boolean
  last: boolean
  open: () => void
}) {
  const move = useMutation(trpc.people.moveMethod.mutationOptions(act(`${name} moved.`)))
  const flip = useMutation(trpc.people.switchMethod.mutationOptions(act(switched)))
  const remove = useMutation(trpc.people.deleteCohort.mutationOptions(act('Method deleted. Its people left the course; their work and marks are kept.')))
  const look = { size: 'sm', variant: 'ghost', disabled: move.isPending || flip.isPending || remove.isPending } as const
  return (
    // On a phone the name stands above the rest of its row.
    <tr className={cx('max-md:flex max-md:flex-wrap max-md:items-center', !enabled && 'text-muted')}>
      <th scope="row" className="wrap-break-word max-md:w-full max-md:pb-0">
        {name} {!enabled && <Badge>Off</Badge>}
        {type === 'guest' && enabled && !guestsAllowed && <p className="text-sm">Guest access is switched off for the whole site, so guests cannot get in yet.</p>}
        {type !== 'manual' && !mayChange && <p className="text-sm text-muted">Teachers are in this course this way, so only a site manager can switch it on or off.</p>}
      </th>
      <td className="tabular-nums max-md:me-auto">
        <span className="md:hidden">Users: </span>
        {people ?? '-'}
      </td>
      <td className="whitespace-nowrap">
        {!first && <Button {...look} icon="arrow-up" aria-label={`Move ${name} up`} onClick={() => move.mutate({ courseId, key, step: -1 })} />}
        {!last && <Button {...look} icon="arrow-down" aria-label={`Move ${name} down`} onClick={() => move.mutate({ courseId, key, step: 1 })} />}
      </td>
      <td className="whitespace-nowrap">
        {mayChange && (
          <Button
            {...look}
            icon={enabled ? 'eye' : 'eye-slash'}
            aria-label={`Switch ${name} ${enabled ? 'off' : 'on'}`}
            onClick={() => flip.mutate({ courseId, key, on: !enabled })}
          />
        )}
        {type === 'manual' && <Button size="sm" variant="ghost" icon="user-plus" aria-label="Enrol users" to={`/courses/${courseId}/participants`} />}
        {(type === 'self' || (type !== 'manual' && mayChange)) && <Button {...look} icon="cog-6-tooth" aria-label={`Settings of ${name}`} onClick={open} />}
        {typeof key === 'number' && mayChange && (
          <Button
            {...look}
            icon="trash"
            aria-label={`Delete ${name}`}
            confirm={`Delete ${name}? The people it enrolled leave the course. Their work and marks are kept.`}
            onClick={() => remove.mutate({ courseId, id: key })}
          />
        )}
      </td>
    </tr>
  )
}
