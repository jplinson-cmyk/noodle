import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { courseRoles } from '../../../shared/people.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { useFrame } from '../../app/frame.tsx'
import { Button, Heading, Load, SearchField, toast } from '../../ui/index.ts'
import { people as counted } from '../people/parts.tsx'
import { GroupsHeader } from './parts.tsx'

type Person = Answer['groups']['members']['people'][number]

/** Who is in the group left, who is not right. */
export default function Members() {
  const courseId = useNumber('course')
  const groupId = useNumber('group')
  const query = useQuery(trpc.groups.members.queryOptions({ courseId, groupId }))
  useFrame({ courseId: query.data && courseId })
  /** Of both lists. A search hides somebody who is ticked, and does not forget them. */
  const [ticked, setTicked] = useState<number[]>([])
  const finish = (done: (people: string) => string) => ({
    ...told,
    onSuccess: (count: number, input: { people: number[] }) => {
      toast(done(counted(count)), 'success')
      setTicked((now) => now.filter((id) => !input.people.includes(id)))
    },
  })
  const add = useMutation(trpc.groups.addMembers.mutationOptions(finish((people) => `${people} added.`)))
  const remove = useMutation(trpc.groups.removeMembers.mutationOptions(finish((people) => `${people} removed.`)))
  const busy = add.isPending || remove.isPending

  return (
    <Load query={query} whole>
      {({ course, group, people }) => {
        const chosen = (inside: boolean) => people.filter((person) => person.inside === inside && ticked.includes(person.id)).map((person) => person.id)
        const [leaving, joining] = [chosen(true), chosen(false)]
        const lists = { ticked, onTick: (id: number, on: boolean) => setTicked((now) => (on ? [...now, id] : now.filter((one) => one !== id))) }
        return (
          <>
            <GroupsHeader course={course} title={`Add or remove members: ${group.name}`} tabTitle="Add or remove group members" tab="Groups" />
            <div className="grid items-start gap-6 md:grid-cols-[1fr_auto_1fr]">
              <List title="Group members" empty="Nobody is in this group." people={people.filter((person) => person.inside)} {...lists} />
              <div className="flex justify-center gap-2 md:mt-24 md:flex-col">
                <Button icon="arrow-left" disabled={busy || joining.length === 0} onClick={() => add.mutate({ courseId, groupId, people: joining })}>
                  Add
                </Button>
                <Button iconEnd="arrow-right" disabled={busy || leaving.length === 0} onClick={() => remove.mutate({ courseId, groupId, people: leaving })}>
                  Remove
                </Button>
              </div>
              <List title="Potential members" empty="Everyone found is in this group." people={people.filter((person) => !person.inside)} {...lists} />
            </div>
            <Button className="mt-4" to={`/courses/${courseId}/groups?chosen=${groupId}`}>
              Back to groups
            </Button>
          </>
        )
      }}
    </Load>
  )
}

function List({ title, empty, people, ticked, onTick }: { title: string; empty: string; people: Person[]; ticked: number[]; onTick: (id: number, on: boolean) => void }) {
  const [search, setSearch] = useState('')
  const text = search.trim().toLowerCase()
  const found = people.filter((person) => `${person.name}\n${person.email}`.toLowerCase().includes(text))
  const count = people.filter((person) => ticked.includes(person.id)).length
  return (
    <section aria-label={title} className="min-w-0 space-y-3">
      <Heading>
        {title} ({found.length})
      </Heading>
      <SearchField value={search} onChange={setSearch} className="w-full" />
      <div className="max-h-96 overflow-y-auto rounded-md border border-line bg-surface p-3">
        {found.length === 0 && <p className="text-muted">{empty}</p>}
        {Object.entries(courseRoles).map(([role, label]) => {
          const those = found.filter((person) => person.role === role)
          if (those.length === 0) return null
          return (
            <fieldset key={role} className="mb-3 last:mb-0">
              <legend className="mb-1 font-semibold">
                {label}s ({those.length})
              </legend>
              {those.map((person) => (
                <label key={person.id} className="flex items-center gap-2.5 rounded-sm px-1 py-1.5 hover:bg-sunk-strong">
                  <input type="checkbox" className="choice" checked={ticked.includes(person.id)} onChange={(event) => onTick(person.id, event.target.checked)} />
                  <span className="min-w-0 wrap-anywhere">
                    {person.name} <span className="text-sm text-muted">{person.email}</span>
                  </span>
                  {person.groups > 0 && <span className="ms-auto shrink-0 text-sm text-muted">{person.groups === 1 ? '1 group' : `${person.groups} groups`}</span>}
                </label>
              ))}
            </fieldset>
          )
        })}
      </div>
      <p role="status" className="text-sm text-muted">
        {count > 0 && `${count} selected`}
      </p>
    </section>
  )
}
