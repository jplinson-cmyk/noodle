import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router'
import { settingsPages } from '../../../shared/settings-pages.ts'
import { trpc } from '../../app/api.ts'
import { Load, PageHeader } from '../../ui/index.ts'
import { adminCrumbs } from './crumbs.ts'
import { SettingsForm } from './settings-form.tsx'

export default function SettingsPage() {
  const { page: name = '' } = useParams()
  const settings = useQuery(trpc.site.settings.queryOptions({ page: name }))
  return (
    <Load query={settings} whole>
      {(data) => {
        const page = settingsPages(data.serverMb)[name]
        return (
          page && (
            <>
              <PageHeader title={page.label} breadcrumbs={adminCrumbs(page.tab, page.label)} />
              <SettingsForm key={name} page={name} label={page.label} fields={page.fields} data={data} />
            </>
          )
        )
      }}
    </Load>
  )
}
