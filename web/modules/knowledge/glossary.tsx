import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { Fragment } from 'react'
import { entryUrl } from '../../../shared/knowledge-text.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Button, Card, Checkbox, cx, EmptyState, Load, Pagination, SearchField, Segments, Select, TextLink, useList } from '../../ui/index.ts'
import { act } from './act.ts'
import { type Entry, EntryText } from './entry.tsx'

type Data = Answer['knowledge']['glossary']['list']
type Place = { activityId: number; courseId: number }

const ways = { alphabet: 'Browse by alphabet', category: 'Browse by category', date: 'Browse by date', author: 'Browse by author' }
const orders = { newest: 'Newest first', oldest: 'Oldest first', updated: 'Last changed first' }

export default function GlossaryHome(place: Place) {
  const { activityId } = place
  const [list, setList] = useList({ browse: '', letter: '', category: '', sort: '', search: '', fullText: 'true', page: 1 })
  const { search } = list
  const fullText = list.fullText === 'true'
  const query = useQuery(trpc.knowledge.glossary.list.queryOptions({ activityId, ...list, fullText }, { placeholderData: keepPreviousData }))
  return (
    <Load query={query}>
      {(data) => (
        <section aria-label="Entries">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <SearchField label="Search the glossary" placeholder="Search" value={search} onChange={(search) => setList({ search })} />
              <Checkbox label="Search full text" value={fullText} onChange={(on: boolean) => setList({ fullText: String(on) })} />
            </div>
            <div className="flex flex-wrap gap-2">
              {data.canPrint && (
                <Button icon="printer" to={`/activities/${activityId}/glossary/print`} target="_blank">
                  Print view
                </Button>
              )}
              {data.canAdd && (
                <Button variant="primary" to={`/activities/${activityId}/glossary/entries/create`}>
                  Add entry
                </Button>
              )}
            </div>
          </div>

          <div className="mb-4 border-b border-line pb-2">
            <Segments<string>
              label="Ways to browse"
              value={data.browse}
              onChange={(browse) => setList({ browse: browse === 'alphabet' ? '' : browse, letter: '', category: '', sort: '', search: '' })}
              options={Object.fromEntries(data.offered.map((way) => [way, way === 'pending' ? `Pending approval (${data.waiting})` : ways[way]]))}
            />
          </div>

          {search === '' && data.browse === 'alphabet' && data.shows_alphabet && <Letters data={data} value={list.letter} onChange={(letter) => setList({ letter })} />}
          {search === '' && data.browse === 'category' && (
            <Select
              className="mb-6 max-w-xs"
              label="Category"
              empty="All categories"
              options={[{ value: 'none', label: 'Not in a category' }, ...data.categories.map(({ id, name }) => ({ value: String(id), label: name }))]}
              value={list.category}
              onChange={(category: string | null) => setList({ category: category ?? '' })}
            />
          )}
          {search === '' && data.browse === 'date' && (
            <Select
              className="mb-6 max-w-xs"
              label="Order"
              options={orders}
              value={list.sort || 'newest'}
              onChange={(sort: string) => setList({ sort: sort === 'newest' ? '' : sort })}
            />
          )}

          <p role="status" className="sr-only">
            {data.total} {data.total === 1 ? 'entry' : 'entries'}
          </p>
          <Entries {...place} data={data} searching={search !== ''} />
          <Pagination page={data.page} perPage={data.perPage} total={data.total} />
        </section>
      )}
    </Load>
  )
}

function Letters({ data, value, onChange }: { data: Data; value: string; onChange: (letter: string) => void }) {
  const letters = [...(data.shows_special ? ['special'] : []), ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', ...(data.shows_all ? [''] : [])]
  return (
    <fieldset aria-label="First letter" className="mb-6 flex flex-wrap gap-1">
      {letters.map((letter) => (
        <button
          key={letter}
          type="button"
          aria-pressed={value === letter}
          onClick={() => onChange(letter)}
          className="min-h-9 min-w-9 rounded-sm px-2 text-accent-content hover:underline aria-pressed:bg-accent-soft aria-pressed:font-bold"
        >
          {letter === '' ? 'All' : letter === 'special' ? 'Special' : letter}
        </button>
      ))}
    </fieldset>
  )
}

function Entries({ activityId, courseId, data, searching }: Place & { data: Data; searching: boolean }) {
  const { entries, browse, format } = data
  if (entries.length === 0) {
    return (
      <Card>
        <EmptyState icon="language" title={searching ? 'No entry matches your search' : 'No entries here'} />
      </Card>
    )
  }
  const headingOf = (entry?: Entry) => entry && (browse === 'alphabet' ? (entry.letter ?? 'Special') : browse === 'author' ? entry.author : null)
  return (
    <div className={format === 'list' ? 'space-y-2' : 'space-y-4'}>
      {entries.map((entry, i) => {
        const heading = headingOf(entry)
        return (
          <Fragment key={entry.id}>
            {heading && heading !== headingOf(entries[i - 1]) && <h2 className="pt-2 text-2xl/7 font-bold wrap-anywhere">{heading}</h2>}
            <article aria-label={entry.concept}>
              <Card className={cx(format === 'list' && 'py-3 sm:py-3')}>
                <EntryText activityId={activityId} courseId={courseId} entry={entry} format={format} />
                <Actions activityId={activityId} data={data} entry={entry} />
              </Card>
            </article>
          </Fragment>
        )
      })}
    </div>
  )
}

function Actions({ activityId, data, entry }: { activityId: number; data: Data; entry: Entry }) {
  const { id, concept } = entry
  const approve = useMutation(trpc.knowledge.glossary.approve.mutationOptions(act('Entry approved.')))
  const remove = useMutation(trpc.knowledge.glossary.remove.mutationOptions(act('Entry deleted.')))
  const waits = data.staff && !entry.isApproved
  const opens = data.allows_comments || data.format === 'continuous'
  if (!waits && !opens && !entry.canChange) return null
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {opens && (
        <TextLink to={entryUrl(activityId, id)} className="text-sm">
          {data.allows_comments ? `Comments (${entry.comments})` : 'Open'}
          <span className="sr-only">: {concept}</span>
        </TextLink>
      )}
      {waits && (
        <Button size="sm" aria-label={`Approve ${concept}`} busy={approve.isPending} onClick={() => approve.mutate({ activityId, id, on: true })}>
          Approve
        </Button>
      )}
      {entry.canChange && (
        <>
          <Button size="sm" variant="ghost" icon="pencil" aria-label={`Edit ${concept}`} to={`${entryUrl(activityId, id)}/edit`} />
          <Button
            size="sm"
            variant="ghost"
            icon="trash"
            aria-label={`Delete ${concept}`}
            confirm="Delete this entry?"
            busy={remove.isPending}
            onClick={() => remove.mutate({ activityId, id })}
          />
        </>
      )}
    </div>
  )
}
