import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { autoCreateForm, mostGroups, newGroups, orderLabels, splitLabels } from '../../../shared/groups.ts'
import { courseRoles } from '../../../shared/people.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { useFrame } from '../../app/frame.tsx'
import { Button, Checkbox, Form, FormSection, Heading, Input, Load, Select, Table, toast, useForm } from '../../ui/index.ts'
import { GroupsHeader, listed } from './parts.tsx'

export default function AutoCreate() {
  const courseId = useNumber('course')
  const query = useQuery(trpc.groups.autoStart.queryOptions({ courseId }))
  useFrame({ courseId: query.data && courseId })
  return (
    <Load query={query} whole>
      {({ course, groupings }) => (
        <>
          <GroupsHeader course={course} title="Auto-create groups" tab="Groups" />
          <NewGroups key={courseId} courseId={courseId} groupings={groupings} />
        </>
      )}
    </Load>
  )
}

const made = (count: number) => (count === 1 ? '1 group created.' : `${count} groups created.`)

function NewGroups({ courseId, groupings }: { courseId: number; groupings: Answer['groups']['autoStart']['groupings'] }) {
  const navigate = useNavigate()
  /** Stays the same while the page is open, so what the preview shows is what Submit makes. */
  const [seed] = useState(() => Math.floor(Math.random() * 2 ** 32))
  const [preview, setPreview] = useState<{ of: string; plan: Answer['groups']['autoCreate'] } | null>(null)
  const form = useForm(autoCreateForm, trpc.groups.autoCreate.mutationOptions(), {
    values: newGroups,
    input: (values) => ({ courseId, seed, form: values }),
    done: (plan, values) => {
      if (!values.create) return setPreview({ of: JSON.stringify(values), plan })
      toast(made(plan.length), 'success')
      navigate(`/courses/${courseId}/groups`)
    },
  })
  const { field, values } = form
  // After a change in the form it would no longer be what Submit makes.
  const plan = preview?.of === JSON.stringify(values) ? preview.plan : null

  return (
    <Form form={form} className="">
      <FormSection title="General" open>
        <Input label="Naming scheme" description="@ becomes a letter (Group A, Group B). # becomes a number (Group 1, Group 2)." required maxLength={140} {...field('scheme')} />
        <Select label="Auto create based on" options={splitLabels} {...field('by')} />
        <Input type="number" label={splitLabels[values.by]} required min={1} max={mostGroups} inputClass="max-w-40" {...field('count')} />
      </FormSection>
      <FormSection title="Group members" open>
        <Select label="Select members with role" options={{ '': 'Everyone', ...courseRoles }} {...field('role')} />
        <Select label="Allocate members" options={orderLabels} {...field('order')} />
        {values.by === 'members' && (
          <Checkbox label="Prevent last small group" description="A last group with less than 70% of the people is spread over the others." {...field('prevent_small')} />
        )}
        <Checkbox label="Leave out people who are in a group already" {...field('skip_grouped')} />
      </FormSection>
      <FormSection title="Grouping" open>
        <Select
          label="Grouping of auto-created groups"
          empty="No grouping"
          options={[{ value: 'new', label: 'New grouping' }, ...groupings.map(({ id, name }) => ({ value: id, label: name }))]}
          {...field('grouping')}
        />
        {values.grouping === 'new' && <Input label="Grouping name" required maxLength={150} {...field('grouping_name')} />}
      </FormSection>
      <p role="status" className="sr-only">
        {plan && `The preview shows ${plan.length === 1 ? '1 group' : `${plan.length} groups`}.`}
      </p>
      {plan && (
        <section aria-label="Preview" className="mb-6 space-y-3">
          <Heading>Preview</Heading>
          <Table
            label="Preview"
            head={
              <>
                <th scope="col">Groups ({plan.length})</th>
                <th scope="col">Group members</th>
                <th scope="col">User count</th>
              </>
            }
          >
            {plan.map((group) => (
              <tr key={group.name}>
                <th scope="row">{group.name}</th>
                <td>{listed(group.people, '-')}</td>
                <td>{group.people.length}</td>
              </tr>
            ))}
          </Table>
        </section>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" busy={form.busy}>
          Preview
        </Button>
        <Button variant="primary" busy={form.busy} onClick={() => form.submit({ create: true })}>
          Submit
        </Button>
        <Button to={`/courses/${courseId}/groups`}>Cancel</Button>
      </div>
    </Form>
  )
}
