import { useMutation, useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { templateForm } from '../../../shared/feedback.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Button, Card, Checkbox, EmptyState, Form, Heading, Input, Submit, Table, toast, useForm } from '../../ui/index.ts'

/** Questions that are kept to use again. */
export default function Templates() {
  const activityId = useNumber('activity')
  const templates = useQuery(trpc.feedback.templates.queryOptions({ activityId }))
  return (
    <ActivityPage activityId={activityId} query={templates} heading="Templates">
      {({ mayShare, answered, templates }) => (
        <>
          <SaveTemplate activityId={activityId} mayShare={mayShare} />
          {templates.length === 0 ? (
            <EmptyState icon="document-duplicate" title="No templates yet" />
          ) : (
            <TemplateTable activityId={activityId} answered={answered} templates={templates} />
          )}
        </>
      )}
    </ActivityPage>
  )
}

function SaveTemplate({ activityId, mayShare }: { activityId: number; mayShare: boolean }) {
  const form = useForm(templateForm, trpc.feedback.saveTemplate.mutationOptions(), {
    values: { title: '', everywhere: false },
    input: (values) => ({ activityId, ...values }),
    saved: 'Template saved.',
    done: (): void => form.reset(),
  })
  return (
    <Card className="mb-6">
      <Form form={form}>
        <Heading level={3}>Save these questions as a template</Heading>
        <Input label="Name" maxLength={200} required {...form.field('title')} />
        {mayShare && <Checkbox label="Every course can use it" {...form.field('everywhere')} />}
        <Submit className="self-start">Save as template</Submit>
      </Form>
    </Card>
  )
}

function TemplateTable({ activityId, answered, templates }: { activityId: number } & Pick<Answer['feedback']['templates'], 'answered' | 'templates'>) {
  const navigate = useNavigate()
  const use = useMutation(
    trpc.feedback.useTemplate.mutationOptions({
      ...told,
      onSuccess({ title }) {
        toast(`Questions added from "${title}".`, 'success')
        navigate(`/activities/${activityId}/feedback/questions`)
      },
    }),
  )
  const remove = useMutation(trpc.feedback.deleteTemplate.mutationOptions({ ...told, onSuccess: () => toast('Template deleted.', 'success') }))
  return (
    <Table
      label="Templates"
      head={
        <>
          <th scope="col">Name</th>
          <th scope="col">Available in</th>
          <th scope="col">Questions</th>
          <th scope="col">
            <span className="sr-only">Actions</span>
          </th>
        </>
      }
    >
      {templates.map(({ id, title, everywhere, questions, mayDelete }) => (
        <tr key={id}>
          <th scope="row" className="min-w-40 wrap-anywhere">
            {title}
          </th>
          <td>{everywhere ? 'Every course' : 'This course'}</td>
          <td>{questions}</td>
          <td>
            <div className="flex gap-2">
              <Button
                size="sm"
                aria-label={`Add the questions of ${title} after the ones here`}
                disabled={use.isPending}
                onClick={() => use.mutate({ activityId, id, replace: false })}
              >
                Add to the end
              </Button>
              <Button
                size="sm"
                aria-label={`Replace the questions here with ${title}`}
                disabled={use.isPending}
                confirm={
                  answered
                    ? 'People have already answered. Replace every question? Their answers then disappear from the analysis, the responses and the export.'
                    : 'Replace every question in this survey?'
                }
                onClick={() => use.mutate({ activityId, id, replace: true })}
              >
                Replace
              </Button>
              {mayDelete && (
                <Button
                  size="sm"
                  variant="ghost"
                  icon="trash"
                  aria-label={`Delete ${title}`}
                  confirm="Delete this template? Surveys made from it stay as they are."
                  onClick={() => remove.mutate({ activityId, id })}
                />
              )}
            </div>
          </td>
        </tr>
      ))}
    </Table>
  )
}
