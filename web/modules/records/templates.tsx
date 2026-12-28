import { useQuery } from '@tanstack/react-query'
import { exampleTemplate, fixedTags, templatesSchema } from '../../../shared/records.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Button, Card, Form, Submit, Textarea, useForm } from '../../ui/index.ts'
import { Arranged } from './entry.tsx'

export default function TemplatesPage() {
  const activityId = useNumber('activity')
  const templates = useQuery(trpc.records.templates.queryOptions({ activityId }))
  return (
    <ActivityPage activityId={activityId} query={templates} heading="Templates">
      {(data) => <Templates activityId={activityId} data={data} />}
    </ActivityPage>
  )
}

function Templates({ activityId, data: { fields, templates, sample } }: { activityId: number; data: Answer['records']['templates'] }) {
  const form = useForm(templatesSchema, trpc.records.saveTemplates.mutationOptions(), {
    values: templates,
    input: (values) => ({ activityId, ...values }),
    saved: 'Templates saved.',
  })
  const fillIn = () => {
    form.set('list_template', exampleTemplate(fields))
    form.set('single_template', exampleTemplate(fields))
  }
  const saved = [
    ['List view, as saved', templates.list_template],
    ['Single view, as saved', templates.single_template],
  ] as const

  return (
    <div className="space-y-6">
      <p>Noodle shows every field with its name. To arrange entries your own way, write a layout in Markdown. Empty a box to go back to the automatic layout.</p>
      <Form form={form}>
        <Card className="space-y-6 [&_textarea]:font-mono">
          <div>
            <p className="font-semibold text-ink">Write these where the answer should appear</p>
            <ul className="mt-2 flex flex-wrap gap-2">
              {[...fields.map((field) => `[[${field.name}]]`), ...fixedTags].map((tag) => (
                <li key={tag} className="min-w-0">
                  <code className="inline-block max-w-full rounded-sm bg-sunk-strong px-2 py-1 text-sm wrap-anywhere text-ink">{tag}</code>
                </li>
              ))}
            </ul>
          </div>
          <Textarea label="List view template" description="Repeated for each entry in the list." rows={10} maxLength={20_000} {...form.field('list_template')} />
          <Textarea label="Single view template" rows={10} maxLength={20_000} {...form.field('single_template')} />
        </Card>
        <div className="flex flex-wrap gap-2">
          <Submit>Save</Submit>
          {fields.length > 0 && (
            <Button confirm="Replace the text in both boxes with all fields?" onClick={fillIn}>
              Fill in all fields
            </Button>
          )}
        </div>
      </Form>
      {sample &&
        saved.map(
          ([heading, template]) =>
            template !== null && (
              <section key={heading} aria-label={heading} className="space-y-2">
                <h3 className="text-xl/6 font-bold">{heading}</h3>
                <Card>
                  <Arranged template={template} fields={fields} entry={sample} />
                </Card>
              </section>
            ),
        )}
    </div>
  )
}
