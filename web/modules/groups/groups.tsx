import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { courseRoles } from '../../../shared/people.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { useFrame } from '../../app/frame.tsx'
import { Avatar, Button, EmptyState, Heading, Load, Markdown, Modal, toast, useList } from '../../ui/index.ts'
import { GroupForm, ImportForm } from './group-form.tsx'
import { GroupsHeader } from './parts.tsx'

type Data = Answer['groups']['list']

/** The groups of a course: list left, members of the chosen group right. */
export default function Groups() {
  const courseId = useNumber('course')
  const [{ chosen }, setList] = useList({ chosen: 0 })
  const query = useQuery(trpc.groups.list.queryOptions({ courseId, chosen }, { placeholderData: keepPreviousData }))
  useFrame({ courseId: query.data && courseId })
  return (
    <Load query={query} whole>
      {(data) => <Page data={data} choose={(id) => setList({ chosen: id })} />}
    </Load>
  )
}

const box = 'divide-y divide-line overflow-y-auto rounded-md border border-line bg-surface'

function Page({ data: { course, groups, open }, choose }: { data: Data; choose: (id: number) => void }) {
  /** id null: a new group. */
  const [form, setForm] = useState<{ id: number | null } | null>(null)
  const [importing, setImporting] = useState(false)
  const remove = useMutation(
    trpc.groups.remove.mutationOptions({
      ...told,
      onSuccess: () => {
        toast('Group deleted. The people stay in the course.', 'success')
        choose(0)
      },
    }),
  )
  const adding = course.mayManage && (
    <>
      <Button variant="primary" onClick={() => setForm({ id: null })}>
        Create group
      </Button>
      <Button to={`/courses/${course.id}/groups/auto-create`}>Auto-create groups</Button>
      <Button onClick={() => setImporting(true)}>Import groups</Button>
    </>
  )

  return (
    <>
      <GroupsHeader course={course} title="Groups" />
      {!open ? (
        <EmptyState icon="user-group" title="No groups yet" actions={adding}>
          Groups let you split a class for discussions, team work and marking.
        </EmptyState>
      ) : (
        // On a phone the members come right after the list, so that a tap on a group shows them.
        <div className="grid items-start gap-6 md:grid-cols-2 md:grid-rows-[auto_1fr]">
          <section aria-label="Groups" className="min-w-0 space-y-4">
            <Heading>Groups</Heading>
            <ul className={`${box} max-h-64 md:max-h-96`}>
              {groups.map((group) => (
                <li key={group.id}>
                  <button
                    type="button"
                    aria-pressed={group.id === open.id}
                    onClick={() => choose(group.id)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-2 text-start hover:bg-sunk-strong aria-pressed:bg-accent-soft aria-pressed:font-semibold aria-pressed:text-accent-content"
                  >
                    <span className="min-w-0 wrap-anywhere">{group.name}</span>
                    <span className="shrink-0 tabular-nums">
                      <span aria-hidden="true">({group.members})</span>
                      <span className="sr-only">{group.members === 1 ? '1 member' : `${group.members} members`}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <Members courseId={course.id} open={open} mayManage={course.mayManage} />
          {course.mayManage && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => setForm({ id: open.id })}>Edit group settings</Button>
                <Button
                  busy={remove.isPending}
                  confirm={`Delete the group ${open.name}? The people stay in the course.`}
                  onClick={() => remove.mutate({ courseId: course.id, groupId: open.id })}
                >
                  Delete selected group
                </Button>
              </div>
              <div className="flex flex-wrap gap-2">{adding}</div>
            </div>
          )}
        </div>
      )}
      <Modal title={form?.id ? 'Edit group' : 'Create group'} size="lg" open={form !== null} onOpenChange={() => setForm(null)}>
        {form && (
          <GroupForm
            courseId={course.id}
            groupId={form.id}
            done={(id) => {
              choose(id)
              setForm(null)
            }}
          />
        )}
      </Modal>
      <Modal title="Import groups" open={importing} onOpenChange={setImporting}>
        <ImportForm courseId={course.id} close={() => setImporting(false)} />
      </Modal>
    </>
  )
}

function Members({ courseId, open, mayManage }: { courseId: number; open: NonNullable<Data['open']>; mayManage: boolean }) {
  return (
    <section aria-label={`Members of ${open.name}`} className="min-w-0 space-y-4 md:row-span-2">
      <Heading>Members of {open.name}</Heading>
      {open.description && <Markdown text={open.description} />}
      {open.members.length === 0 ? (
        <p className="text-muted">Nobody is in this group yet.</p>
      ) : (
        <ul className={`${box} max-h-96`}>
          {open.members.map((member) => (
            <li key={member.id} className="flex items-center gap-3 px-4 py-2">
              <Avatar name={member.name} picture={member.picture} size={28} />
              <span className="min-w-0 wrap-anywhere">{member.name}</span>
              <span className="ms-auto text-sm text-muted">{member.role && courseRoles[member.role as keyof typeof courseRoles]}</span>
            </li>
          ))}
        </ul>
      )}
      {mayManage && <Button to={`/courses/${courseId}/groups/${open.id}/members`}>Add/remove users</Button>}
    </section>
  )
}
