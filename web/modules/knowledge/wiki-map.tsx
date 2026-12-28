import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { type ReactNode, useState } from 'react'
import { type WikiMap, wikiMaps } from '../../../shared/knowledge.ts'
import type { WikiPlace } from '../../../shared/knowledge-text.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Card, Load, Select, Time } from '../../ui/index.ts'
import { PageLink, type Tab } from './wiki-parts.tsx'

type Data = Answer['knowledge']['wiki']['map']
type Item = Data['items'][number]

/** The pages of the wiki in one of six ways. */
export function MapTab({ at }: Tab) {
  const [map, setMap] = useState<WikiMap>('list')
  const query = useQuery(trpc.knowledge.wiki.map.queryOptions({ ...at, map }, { placeholderData: keepPreviousData }))
  return (
    <div className="space-y-4">
      <Select className="max-w-xs" label="Show" options={wikiMaps} value={map} onChange={setMap} />
      <Load query={query}>{(data) => <Card>{data.hasPages ? <Pages at={at} data={data} /> : <p className="text-muted">This wiki has no pages yet.</p>}</Card>}</Load>
    </div>
  )
}

function Pages({ at, data: { map, items, linkedFrom } }: { at: WikiPlace; data: Data }) {
  const link = (item: Item) => <PageLink at={at} title={item.title} written={item.written} />
  const list = (items: Item[], line = link) =>
    items.length === 0 ? (
      <p className="text-muted">None</p>
    ) : (
      <ul className="space-y-1.5">
        {items.map((item) => (
          <li key={item.title}>{line(item)}</li>
        ))}
      </ul>
    )
  const withChange = (item: Item) => (
    <>
      {link(item)}
      {item.change && (
        <span className="block text-sm wrap-anywhere text-muted">
          {item.change.by}, <Time value={item.change.at} />
        </span>
      )}
    </>
  )

  if (map === 'list') {
    const letters = Map.groupBy(items, (item) => ([...item.title][0] ?? '').toUpperCase())
    return (
      <div className="space-y-4">
        {[...letters].map(([letter, items]) => (
          <Part key={letter} title={letter}>
            {list(items)}
          </Part>
        ))}
      </div>
    )
  }
  if (map === 'links') {
    return (
      <div className="grid gap-6 sm:grid-cols-2">
        <Part title="Pages this one links to">{list(items)}</Part>
        <Part title="Pages that link here">{list(linkedFrom)}</Part>
      </div>
    )
  }
  if (map === 'index') {
    return (
      <>
        <p className="mb-3 text-sm text-muted">Every page that links lead to, starting from the first page.</p>
        {list(items, (item) => (
          <div style={{ paddingInlineStart: `${(Math.min(item.level, 8) - 1) * 1.25}rem` }}>
            <span className="sr-only">Level {item.level}: </span>
            {link(item)}
          </div>
        ))}
      </>
    )
  }
  return (
    <>
      {map === 'orphaned' && <p className="mb-3 text-sm text-muted">Pages that no other page links to.</p>}
      {list(items, withChange)}
    </>
  )
}

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <section>
    <h3 className="mb-1 font-bold">{title}</h3>
    {children}
  </section>
)
