import { useQuery } from '@tanstack/react-query'
import { type FormEvent, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { matches, type SettingsPage, searchSettings, settingsPages } from '../../../shared/settings-pages.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Alert, Button, Card, EmptyState, Heading, Input, Load, PageHeader, Tabs, TextLink, useList } from '../../ui/index.ts'
import { SettingsForm } from './settings-form.tsx'

type Item = Answer['site']['hub']['menu'][number]
const tabs = ['General', 'Users', 'Courses', 'Grades', 'Plugins', 'Appearance', 'Server', 'Reports']

export default function HubPage() {
  const hub = useQuery(trpc.site.hub.queryOptions())
  return (
    <Load query={hub} whole>
      {(hub) => <Hub {...hub} />}
    </Load>
  )
}

function Hub({ menu, version, serverMb }: Answer['site']['hub']) {
  const [{ tab, q }] = useList({ tab: '', q: '' })
  const search = q.trim()
  const shown = tabs.filter((name) => menu.some((item) => item.tab === name))
  // While a search is open no tab is the current one. The kit would take the one whose address looks most like this page; with a slash at the end none does.
  const at = search ? '/admin/' : '/admin'
  const current = shown.find((name) => name.toLowerCase() === tab.toLowerCase()) ?? shown[0]

  return (
    <>
      <PageHeader
        title="Site administration"
        breadcrumbs={[{ label: 'Home', to: '/' }, { label: 'Site administration', to: '/admin' }, { label: search ? 'Search results' : (current ?? '') }]}
      />
      <Search key={q} start={q} />
      <Tabs
        label="Site administration"
        max={8}
        items={shown.map((name) => ({ label: name, url: name === shown[0] ? at : `${at}?tab=${name.toLowerCase()}`, current: !search && name === current }))}
      />
      {search ? (
        <Results search={search} menu={menu} serverMb={serverMb} />
      ) : (
        <>
          {serverMb !== null && current === shown[0] && <Notices />}
          <Groups items={menu.filter((item) => item.tab === current)} />
          <p className="mt-4 text-sm text-muted">Noodle version {version}</p>
        </>
      )}
    </>
  )
}

function Search({ start }: { start: string }) {
  const navigate = useNavigate()
  const [text, setText] = useState(start)
  const send = (event: FormEvent) => {
    event.preventDefault()
    navigate(text.trim() ? `/admin?${new URLSearchParams({ q: text.trim() })}` : '/admin')
  }
  return (
    <search className="mb-4 block max-w-lg">
      <form onSubmit={send} className="flex items-end gap-2">
        <Input
          type="search"
          name="q"
          icon="magnifying-glass"
          label="Search settings and pages"
          hideLabel
          placeholder="Search settings and pages"
          maxLength={100}
          className="min-w-0 flex-1"
          value={text}
          onChange={setText}
        />
        <Button type="submit">Search</Button>
      </form>
    </search>
  )
}

function Notices() {
  const notices = useQuery(trpc.site.notices.queryOptions())
  return (
    <section className="mb-6" aria-labelledby="notices">
      <h2 id="notices" className="mb-2 text-xl font-bold text-ink">
        Notices
      </h2>
      <Load query={notices} empty={<p className="text-muted">Nothing needs your attention.</p>}>
        {(notices) =>
          notices.map(({ tone, title, text, url }) => (
            <Alert key={title} tone={tone} className="mb-2">
              <Link to={url} className="font-semibold underline">
                {title}
              </Link>
              : {text}
            </Alert>
          ))
        }
      </Load>
    </section>
  )
}

const Groups = ({ items }: { items: Item[] }) => (
  <Card className="divide-y divide-line py-0! sm:py-0!">
    {[...Map.groupBy(items, (item) => item.group)].map(([group, links]) => (
      <section key={group} className="grid gap-2 py-5 md:grid-cols-[1fr_3fr] md:gap-6">
        <Heading>{group}</Heading>
        <ul className="space-y-2">
          {links.map((item) => (
            <li key={item.url}>
              <TextLink to={item.url}>{item.label}</TextLink>
            </li>
          ))}
        </ul>
      </section>
    ))}
  </Card>
)

// ---- Search

const trail = ({ tab, group }: { tab: string; group: string }) => (tab === group ? tab : `${tab} / ${group}`)

/** Pages, and the settings themselves, ready to change. Only administrators find settings. */
function Results({ search, menu, serverMb }: { search: string; menu: Item[]; serverMb: number | null }) {
  const pages = useMemo(() => (serverMb === null ? {} : settingsPages(serverMb)), [serverMb])
  const found = menu.filter((item) => matches(search, `${item.label} ${item.group}`))
  const settings = Object.entries(searchSettings(pages, search)).flatMap(([name, keys]) => (pages[name] ? [{ name, keys, page: pages[name] }] : []))

  return (
    <>
      <Heading className="mb-4">Search results for: {search}</Heading>
      {found.length === 0 && settings.length === 0 && (
        <EmptyState icon="magnifying-glass" title={`No results for ${search}`}>
          Try fewer or other words.
        </EmptyState>
      )}
      {found.length > 0 && (
        <Card className="mb-6">
          <Heading level={3} className="mb-2">
            Pages
          </Heading>
          <ul className="space-y-1">
            {found.map((item) => (
              <li key={item.url}>
                <span className="text-muted">{trail(item)} /</span> <TextLink to={item.url}>{item.label}</TextLink>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {settings.map(({ name, keys, page }) => (
        <Found key={`${name} ${keys}`} name={name} keys={keys} page={page} />
      ))}
    </>
  )
}

function Found({ name, keys, page }: { name: string; keys: string[]; page: SettingsPage }) {
  const settings = useQuery(trpc.site.settings.queryOptions({ page: name }))
  const fields = Object.fromEntries(Object.entries(page.fields).filter(([key]) => keys.includes(key)))
  return (
    <section className="mb-6">
      <h3 className="mb-2 text-muted">
        {trail(page)} / <TextLink to={`/admin/settings/${name}`}>{page.label}</TextLink>
      </h3>
      <Load query={settings}>{(data) => <SettingsForm page={name} label={page.label} fields={fields} data={data} found />}</Load>
    </section>
  )
}
