import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import type { Addon } from '../../../shared/addons.ts'
import { trpc } from '../../app/api.ts'
import { Alert, Badge, Button, Card, type Crumb, Load, PageHeader, toast, useList } from '../../ui/index.ts'
import { Ask, type Question, questions, titleOf } from './ask.tsx'
import { type Changed, DownloadsLink, InstallForm } from './install.tsx'
import { StartingAgain, takeNews } from './starting-again.tsx'

const headings = { plugin: 'Plugins', theme: 'Themes' }
const none = { plugin: 'No plugin is installed.', theme: 'No theme is installed. The site has the look of Noodle itself.' }

/** Adds plugins and themes and turns them on and off. With ?do=off&addon=levels it asks about that one, and shows nothing else. */
export default function AddonsPage() {
  const navigate = useNavigate()
  const [{ kind, do: asked, addon: id }] = useList({ kind: '', do: '', addon: '' })
  const list = useQuery(trpc.addons.list.queryOptions())
  const [waiting, setWaiting] = useState<{ id: string | null; message: string; boot: string } | null>(null)

  const one = list.data?.addons.find((addon) => addon.id === id)
  const question = one && questions.find((name) => name === asked)
  const isTheme = one ? one.kind === 'theme' : kind === 'theme'
  const title = one && question ? titleOf(question, one) : 'Add-ons'
  const tab = isTheme ? 'Appearance' : 'Plugins'
  const crumbs: Crumb[] = [
    { label: 'Site administration', to: '/admin' },
    { label: tab, to: `/admin?tab=${tab.toLowerCase()}` },
    { label: 'Add-ons', to: question && '/admin/addons' },
    ...(question ? [{ label: title }] : []),
  ]

  const done = ({ message, restarts }: Changed) => {
    if (restarts) return setWaiting({ id: one?.id ?? null, message, boot: list.data?.boot ?? '' })
    toast(message, 'success')
    navigate(isTheme ? '/admin/addons?kind=theme' : '/admin/addons')
  }

  if (waiting) return <StartingAgain {...waiting} />
  return (
    <Load query={list} whole>
      {({ on, unreadable, addons }) => (
        <>
          <PageHeader title={title} breadcrumbs={crumbs}>
            {!question && 'Plugins give Noodle something new to do. Themes give it another look. Both are extra: Noodle works without them.'}
          </PageHeader>
          <div className="max-w-3xl space-y-6">
            {one && question ? (
              <Card>
                <Ask key={`${question} ${one.id}`} question={question} addon={one} done={done} />
              </Card>
            ) : (
              <>
                <News addons={addons} />
                {!on && (
                  <Alert tone="warning">
                    All plugins and themes are off now, because the server file .env says ADDONS=false. Take that line out and start Noodle again to use them.
                  </Alert>
                )}
                {unreadable && (
                  <Alert tone="warning">The list of plugins could not be read, so all of them are off. Their data is still there. Turn them on again one by one.</Alert>
                )}
                {(isTheme ? (['theme', 'plugin'] as const) : (['plugin', 'theme'] as const)).map((kind) => (
                  <Section key={kind} kind={kind} addons={addons.filter((addon) => addon.kind === kind)} />
                ))}
                <Card>
                  <h2 className="mb-3 text-xl/6 font-bold">Add a plugin or theme</h2>
                  <ol className="mb-6 list-decimal space-y-1 ps-5">
                    <li>
                      Open the page with the downloads of Noodle. It has one zip file for every plugin and theme. <DownloadsLink />
                    </li>
                    <li>Download the one you want. Its name starts with plugin- or theme-. Do not unpack it.</li>
                    <li>Choose that file here, type your password and press Install.</li>
                  </ol>
                  <InstallForm
                    label="Zip file"
                    description="At most 5 MB. A plugin has to be one that was published with Noodle; any other is refused."
                    button="Install"
                    done={done}
                  />
                </Card>
              </>
            )}
          </div>
        </>
      )}
    </Load>
  )
}

/** What was done before the program started again. */
function News({ addons }: { addons: Addon[] }) {
  const [news, setNews] = useState<ReturnType<typeof takeNews>>(null)
  useEffect(() => setNews((now) => now ?? takeNews()), [])
  if (!news) return null
  const broken = addons.find((addon) => addon.id === news.id && addon.problem)
  return broken ? (
    <Alert tone="danger" role="alert">
      {broken.name} did not start. {broken.problem}
    </Alert>
  ) : (
    <Alert tone="success" dismissible>
      {news.message}
    </Alert>
  )
}

const Section = ({ kind, addons }: { kind: Addon['kind']; addons: Addon[] }) => (
  <section aria-labelledby={`${kind}s`}>
    <h2 id={`${kind}s`} className="mb-3 text-xl/6 font-bold">
      {headings[kind]}
    </h2>
    {addons.length === 0 ? (
      <p className="text-muted">{none[kind]}</p>
    ) : (
      <ul className="space-y-3">
        {addons.map((addon) => (
          <li key={addon.id}>
            <OneAddon addon={addon} />
          </li>
        ))}
      </ul>
    )}
  </section>
)

function OneAddon({ addon }: { addon: Addon }) {
  const { id, kind, name, description, author, version, on, problem } = addon
  const isTheme = kind === 'theme'
  const ask = (question: Question) => ({ size: 'sm' as const, to: `/admin/addons?${new URLSearchParams({ do: question, addon: id })}` })
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="min-w-0 text-lg font-semibold wrap-anywhere">{name}</h3>
        <Badge tone={on ? 'success' : 'neutral'}>{isTheme ? (on ? 'In use' : 'Not in use') : on ? 'On' : 'Off'}</Badge>
      </div>
      <p className="text-sm text-muted">{[version && `Version ${version}`, author].filter(Boolean).join(' · ')}</p>
      <p className="mt-2 wrap-anywhere">{description}</p>
      {problem && (
        <Alert tone="warning" className="mt-3">
          {problem}
        </Alert>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        {on ? (
          <Button {...ask('off')} aria-label={titleOf('off', addon)}>
            {isTheme ? 'Stop using' : 'Turn off'}
          </Button>
        ) : (
          <Button variant="primary" {...ask('on')} aria-label={titleOf('on', addon)}>
            {isTheme ? 'Use this theme' : 'Turn on'}
          </Button>
        )}
        <Button {...ask('update')} aria-label={titleOf('update', addon)}>
          Update
        </Button>
        <Button {...ask('remove')} aria-label={titleOf('remove', addon)}>
          Remove
        </Button>
      </div>
    </Card>
  )
}
