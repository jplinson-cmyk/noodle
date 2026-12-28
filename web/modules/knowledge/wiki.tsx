import { useQuery } from '@tanstack/react-query'
import type { ComponentType } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { type WikiTab, wikiTabs, wikiUrl } from '../../../shared/knowledge-text.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Alert, Button, Card, EmptyState, Load, Select, Tabs, Time } from '../../ui/index.ts'
import { Administration } from './wiki-administration.tsx'
import { Comments } from './wiki-comments.tsx'
import { Edit } from './wiki-edit.tsx'
import { Files } from './wiki-files.tsx'
import { History } from './wiki-history.tsx'
import { MapTab } from './wiki-map.tsx'
import { PageText, type Tab, type Wiki } from './wiki-parts.tsx'

const names: Record<WikiTab, string> = {
  view: 'View',
  edit: 'Edit',
  comments: 'Comments',
  history: 'History',
  map: 'Map',
  files: 'Files',
  administration: 'Administration',
}
const screens: Record<WikiTab, ComponentType<Tab>> = { view: View, edit: Edit, comments: Comments, history: History, map: MapTab, files: Files, administration: Administration }
/** These say something about a page that nobody has written yet, too. */
const withoutPage: WikiTab[] = ['edit', 'map', 'administration']

/** One page of a wiki with its tabs. The address says which: ?space=g12&title=Page+name&tab=history */
export default function WikiHome({ activityId }: { activityId: number }) {
  const [params] = useSearchParams()
  const asked = { space: params.get('space') ?? undefined, title: params.get('title') ?? undefined }
  const query = useQuery(
    trpc.knowledge.wiki.page.queryOptions(
      { activityId, ...asked },
      // From the bare address of the activity to a tab of the same page nothing has to flash. Another page never stands in: a tab would work on the wrong one.
      { placeholderData: (before) => (before?.wiki?.space === asked.space && before?.wiki?.title === asked.title ? before : undefined) },
    ),
  )
  return (
    <Load query={query}>
      {({ mode, wiki }) => (wiki ? <WikiPage activityId={activityId} mode={mode} wiki={wiki} tab={params.get('tab') as WikiTab | null} /> : <NoWiki mode={mode} />)}
    </Load>
  )
}

type Mode = Answer['knowledge']['wiki']['page']['mode']

const NoWiki = ({ mode }: { mode: Mode }) => (
  <Card>
    <EmptyState icon="document-duplicate" title="No wiki to show yet">
      {mode === 'individual'
        ? 'Every student gets a wiki of their own here. There are no students yet.'
        : 'Each group writes its own wiki here, and you are not in a group yet. Ask your teacher to add you to one.'}
    </EmptyState>
  </Card>
)

function WikiPage({ activityId, mode, wiki, tab: asked }: { activityId: number; mode: Mode; wiki: Wiki; tab: WikiTab | null }) {
  const navigate = useNavigate()
  const at = { activityId, space: wiki.space, title: wiki.title }
  const offered = wikiTabs.filter((tab) => (tab === 'edit' ? wiki.canWrite : tab !== 'administration' || wiki.staff))
  const wanted = offered.find((tab) => tab === asked) ?? 'view'
  const tab = wiki.page || withoutPage.includes(wanted) ? wanted : 'view'
  const Shown = screens[tab]
  return (
    <div className="space-y-4">
      {wiki.hidesPages && (
        <Alert tone="warning">
          Students cannot open some pages of this wiki, because of the group mode or grouping it has now. Nothing is lost: change the group settings back and the pages show again.
        </Alert>
      )}
      {wiki.spaces.length > 1 && (
        <Select
          className="max-w-xs"
          label={mode === 'individual' ? 'Wiki of' : 'Group'}
          options={wiki.spaces}
          value={wiki.space}
          onChange={(space: string) => navigate(wikiUrl({ activityId, space, title: wiki.firstPage }))}
        />
      )}
      <Tabs bare max={wikiTabs.length} label="Wiki page" items={offered.map((one) => ({ label: names[one], url: wikiUrl(at, one), current: one === tab }))} />
      <h2 className="text-2xl/7 font-bold wrap-anywhere">{wiki.title}</h2>
      {!wiki.canWrite && <p className="text-sm text-muted">You can read this wiki, but you cannot change it or comment on it.</p>}
      <Shown key={wikiUrl(at)} at={at} wiki={wiki} />
    </div>
  )
}

function View({ at, wiki: { page, canWrite } }: Tab) {
  if (!page) {
    return (
      <Card>
        <EmptyState
          icon="document-duplicate"
          title="This page has not been written yet"
          actions={
            canWrite && (
              <Button variant="primary" to={wikiUrl(at, 'edit')}>
                Write this page
              </Button>
            )
          }
        />
      </Card>
    )
  }
  return (
    <>
      <Card>
        <PageText at={at} text={page.body} unwritten={page.unwritten} />
      </Card>
      <p className="text-sm wrap-anywhere text-muted">
        Last changed by {page.writer} on <Time value={page.written_at} />
      </p>
    </>
  )
}
