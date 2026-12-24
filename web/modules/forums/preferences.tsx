import { useQuery } from '@tanstack/react-query'
import { digests, type ForumPreferences, forumPreferences } from '../../../shared/forums.ts'
import { trpc } from '../../app/api.ts'
import { Checkbox, Form, Load, PageHeader, Select, Submit, useForm } from '../../ui/index.ts'

export default function ForumPreferencesPage() {
  const preferences = useQuery(trpc.forums.preferences.queryOptions())
  return (
    <>
      <PageHeader title="Forum preferences" breadcrumbs={[{ label: 'Preferences', to: '/user/preferences' }, { label: 'Forum preferences' }]} />
      <Load query={preferences}>{(values) => <PreferencesForm values={values as ForumPreferences} />}</Load>
    </>
  )
}

function PreferencesForm({ values }: { values: ForumPreferences }) {
  const form = useForm(forumPreferences, trpc.forums.savePreferences.mutationOptions(), { values, saved: 'Changes saved' })
  return (
    <Form form={form} className="max-w-xl space-y-6">
      <Select
        label="Email digest type"
        description="A digest is one email a day in place of one for each post. Announcements always come at once."
        options={digests}
        {...form.field('digest')}
      />
      <Checkbox label="When I post in a forum, subscribe me to that discussion" {...form.field('subscribe')} />
      <Checkbox label="Highlight new posts for me" description="Forums then count the posts you have not seen yet." {...form.field('track')} />
      <Submit>Save changes</Submit>
    </Form>
  )
}
