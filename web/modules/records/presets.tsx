import { useMutation, useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { presetSchema } from '../../../shared/records.ts'
import { readyPresets } from '../../../shared/records-presets.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Button, Card, FileField, Form, Heading, Submit, toast, useForm } from '../../ui/index.ts'

export default function PresetsPage() {
  const activityId = useNumber('activity')
  const presets = useQuery(trpc.records.presets.queryOptions({ activityId }))
  return (
    <ActivityPage activityId={activityId} query={presets} heading="Presets">
      {(data) => <Presets activityId={activityId} data={data} />}
    </ActivityPage>
  )
}

function Presets({ activityId, data: { hasFields, hasTemplates } }: { activityId: number; data: Answer['records']['presets'] }) {
  const navigate = useNavigate()
  const used = (added: number) => {
    toast(`Preset used. ${added === 0 ? 'All its fields were here already.' : added === 1 ? 'One field added.' : `${added} fields added.`}`, 'success')
    navigate(`/activities/${activityId}/database/fields`)
  }
  const use = useMutation(trpc.records.usePreset.mutationOptions({ ...told, onSuccess: used }))
  const form = useForm(presetSchema, trpc.records.usePresetFile.mutationOptions(), { values: { preset: null }, input: (values) => ({ activityId, ...values }), done: used })

  return (
    <div className="space-y-6">
      <p>A preset adds its fields and, if it has them, its templates. Fields you already have and all entries stay.</p>
      <ul className="grid gap-4 sm:grid-cols-2">
        {(Object.keys(readyPresets) as (keyof typeof readyPresets)[]).map((preset) => {
          const { label, description, fields } = readyPresets[preset]
          return (
            <li key={preset}>
              <Card className="flex h-full flex-col gap-3">
                <Heading level={3}>{label}</Heading>
                <p>{description}</p>
                <p className="text-sm text-muted">{fields.map((field) => field.name).join(', ')}</p>
                <div className="mt-auto">
                  <Button
                    size="sm"
                    aria-label={`Use this preset: ${label}`}
                    busy={use.isPending && use.variables.preset === preset}
                    disabled={use.isPending}
                    onClick={() => use.mutate({ activityId, preset })}
                  >
                    Use this preset
                  </Button>
                </div>
              </Card>
            </li>
          )
        })}
      </ul>

      <Card className="space-y-6">
        <Form form={form} className="space-y-4">
          <Heading level={3}>Import a preset</Heading>
          <FileField label="Preset file" description="A file saved here from another Database." accept=".json" {...form.field('preset')} />
          <Submit variant="default" confirm={hasTemplates ? 'Templates in the file replace yours. Import it?' : undefined}>
            Import preset
          </Submit>
        </Form>
        {hasFields && (
          <div className="space-y-3 border-t border-line pt-6">
            <Heading level={3}>Export this database as a preset</Heading>
            <p>Saves the fields and templates to a file, without any entries.</p>
            <Button icon="arrow-down-tray" href={`/activities/${activityId}/database/presets/download`}>
              Save as preset file
            </Button>
          </div>
        )}
      </Card>
    </div>
  )
}
