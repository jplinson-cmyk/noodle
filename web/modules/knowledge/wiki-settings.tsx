import { skipToken, useQuery } from '@tanstack/react-query'
import { type WikiSettings, wikiModes } from '../../../shared/knowledge.ts'
import { maxTitle } from '../../../shared/knowledge-text.ts'
import { trpc } from '../../app/api.ts'
import { type BoundForm, FormSection, Input, Select } from '../../ui/index.ts'

/** The wiki's part of the form for an activity. */
export default function WikiSettingsForm({ form: around, activityId }: { form: BoundForm; activityId: number | null }) {
  const form = around as BoundForm<WikiSettings>
  const { data: started = false } = useQuery(trpc.knowledge.wiki.isStarted.queryOptions(activityId === null ? skipToken : { activityId }))
  const isNew = activityId === null
  return (
    <FormSection title="Wiki" open>
      <div className="space-y-6">
        <Select
          label="Wiki mode"
          options={wikiModes}
          disabled={started}
          description={
            started
              ? 'This stays as it is, because people have already written pages.'
              : 'Collaborative: everyone, or each group when you use groups, writes the same pages. Individual: each student has their own wiki, which only they and staff can see.'
          }
          {...form.field('mode')}
        />
        <Input
          label="First page name"
          required={isNew}
          disabled={!isNew}
          maxLength={maxTitle}
          description={isNew ? 'Everyone starts here. You cannot change this name later.' : 'The first page keeps its name.'}
          {...form.field('first_page')}
        />
      </div>
    </FormSection>
  )
}
