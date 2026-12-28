import { useQuery } from '@tanstack/react-query'
import { groupVisibilityLabels } from '../../../shared/course.ts'
import { groupForm, importForm, longestText, newGroup } from '../../../shared/groups.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { FileField, Form, Input, Load, MarkdownField, Select, Switch, toast, useForm } from '../../ui/index.ts'
import { FormButtons } from '../people/parts.tsx'

/** groupId null: a new one. */
type Own = { courseId: number; groupId: number | null; done: (id: number) => void }

export function GroupForm(own: Own) {
  return own.groupId === null ? <Fields {...own} values={newGroup} hasMembers={false} /> : <Existing {...own} groupId={own.groupId} />
}

function Existing({ groupId, ...own }: Own & { groupId: number }) {
  const query = useQuery(trpc.groups.group.queryOptions({ courseId: own.courseId, groupId }))
  return <Load query={query}>{(group) => <Fields {...own} groupId={groupId} {...group} />}</Load>
}

function Fields({ courseId, groupId, done, values, hasMembers }: Own & Answer['groups']['group']) {
  const form = useForm(groupForm, trpc.groups.save.mutationOptions(), { values, input: (values) => ({ courseId, groupId, form: values }), done, saved: 'Group saved.' })
  return (
    <Form form={form}>
      <Input label="Group name" required maxLength={150} {...form.field('name')} />
      <Input label="Group ID number" maxLength={100} {...form.field('id_number')} />
      <MarkdownField label="Group description" rows={4} maxLength={longestText} {...form.field('description')} />
      <Switch label="Group messaging" description="Members get a shared conversation." {...form.field('messaging')} />
      <Select
        label="Group membership visibility"
        description="Cannot change once the group has members."
        disabled={hasMembers}
        options={groupVisibilityLabels}
        {...form.field('visibility')}
      />
      <Input
        type="password"
        label="Enrolment key"
        description="Learners who enrol themselves with this key land in this group. Turn on group keys in the self enrolment settings first."
        autoComplete="off"
        maxLength={100}
        {...form.field('enrolment_key')}
      />
      <FormButtons />
    </Form>
  )
}

export function ImportForm({ courseId, close }: { courseId: number; close: () => void }) {
  const form = useForm(importForm, trpc.groups.importFile.mutationOptions(), {
    values: { file: null },
    input: (values) => ({ courseId, ...values }),
    done: ({ made, skipped }) => {
      toast(`Groups made: ${made}. Rows skipped: ${skipped}.`, skipped ? 'info' : 'success')
      close()
    },
  })
  return (
    <Form form={form}>
      <p className="text-muted">
        A CSV file with column names in the first row: name (needed), id_number, description, enrolment_key, grouping. Names that exist already are skipped.
      </p>
      <FileField label="File" required accept=".csv,.txt" maxMb={1} {...form.field('file')} />
      <FormButtons>Import groups</FormButtons>
    </Form>
  )
}
