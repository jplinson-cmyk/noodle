import { type KeyboardEvent, type MouseEvent, useState } from 'react'
import { Link } from 'react-router'
import { type Answer, api, queryClient, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { ActivityIcon, Button, cx, Icon, Input, Modal, ModalButtons } from '../../ui/index.ts'
import { share, useAct } from './outline.ts'

type Type = Answer['content']['tools']['offered'][number]

const groups: Record<string, string> = {
  all: 'All',
  activities: 'Activities',
  resource: 'Resources',
  starred: 'Starred',
  assessment: 'Assessment',
  collaboration: 'Collaboration',
  communication: 'Communication',
  interactive: 'Interactive content',
  other: 'Other',
}

const starsKey = (courseId: number) => trpc.content.tools.queryKey({ courseId })

/** "Add an activity or resource". nested: into a subsection, which cannot hold another one. */
export function Chooser({
  courseId,
  sectionId,
  nested,
  tools,
  onClose,
}: {
  courseId: number
  sectionId: number
  nested: boolean
  tools: Answer['content']['tools']
  onClose: () => void
}) {
  const act = useAct()
  const [group, setGroup] = useState('all')
  const [search, setSearch] = useState('')
  const [about, setAbout] = useState<Type | null>(null)
  const { starred } = tools
  const words = search.trim().toLowerCase()

  const types = tools.offered.filter((type) => !(nested && type.key === 'subsection'))
  const shown = types.filter((type) => {
    if (words) return `${type.label} ${type.description}`.toLowerCase().includes(words)
    if (group === 'activities') return type.category !== 'resource'
    return group === 'all' || (group === 'starred' ? starred.includes(type.key) : type.category === group)
  })

  const star = (key: string) => {
    const on = !starred.includes(key)
    queryClient.setQueryData(starsKey(courseId), (now) => now && { ...now, starred: on ? [...now.starred, key] : now.starred.filter((other) => other !== key) })
    api.content.star.mutate({ type: key, on }).catch(told.onError)
  }
  /** Everything has a form to fill in first, except a subsection: that starts with a name to change on the page. */
  const pick = (type: Type) => (event: MouseEvent) => {
    if (type.key === 'subsection') {
      event.preventDefault()
      act(async () => {
        const { title } = await api.content.addSubsection.mutate({ sectionId })
        share({ said: `${title} added.` })
      })
    }
    onClose()
  }
  const url = (type: Type) => `/courses/${courseId}/sections/${sectionId}/activities/create/${type.key}`

  return (
    <Modal title="Add an activity or resource" size="lg" open onOpenChange={onClose}>
      {about ? (
        <>
          <div className="flex items-center gap-3">
            <ActivityIcon icon={about.icon} category={about.category} />
            <h3 className="text-xl font-bold">{about.label}</h3>
          </div>
          <p className="mt-4">{about.description}</p>
          <ModalButtons>
            <Button onClick={() => setAbout(null)}>Back</Button>
            <Button variant="primary" to={url(about)} onClick={pick(about)}>
              Add
            </Button>
          </ModalButtons>
        </>
      ) : (
        <div className="space-y-4">
          <Input type="search" autoFocus icon="magnifying-glass" label="Search activities and resources" hideLabel placeholder="Search" value={search} onChange={setSearch} />
          <div className={cx('grid gap-4', !words && 'md:grid-cols-[11rem_1fr]')}>
            {!words && (
              // biome-ignore lint/a11y/useSemanticElements: a row of buttons, not the fields of a form
              <div role="group" aria-label="Categories" className="flex flex-wrap content-start gap-1 md:flex-col">
                {Object.entries(groups)
                  .filter(([key]) => ['all', 'activities', 'starred'].includes(key) || types.some((type) => type.category === key))
                  .map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setGroup(key)}
                      aria-pressed={group === key}
                      className="min-h-9 rounded-sm px-3 py-1 text-start aria-pressed:bg-accent aria-pressed:text-accent-foreground not-aria-pressed:hover:bg-sunk-strong"
                    >
                      {label}
                    </button>
                  ))}
              </div>
            )}
            <div className="min-h-64">
              <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" onKeyDown={walk}>
                {shown.map((type) => (
                  <li key={type.key} className="flex items-center gap-2 rounded-md border border-line p-2 hover:border-line-strong hover:bg-sunk">
                    <Link data-tile to={url(type)} onClick={pick(type)} className="flex min-w-0 flex-1 items-center gap-3 rounded-sm sm:flex-col sm:items-start sm:gap-1">
                      <ActivityIcon icon={type.icon} category={type.category} size={40} />
                      <span className="min-w-0 wrap-anywhere">{type.label}</span>
                    </Link>
                    <span className="flex shrink-0 flex-col">
                      <Small label={`Star ${type.label}`} pressed={starred.includes(type.key)} onClick={() => star(type.key)} />
                      <Small label={`About ${type.label}`} onClick={() => setAbout(type)} />
                    </span>
                  </li>
                ))}
              </ul>
              {shown.length === 0 && <p role="status">{words ? `No results found for "${search.trim()}".` : 'No starred items yet.'}</p>}
            </div>
          </div>
        </div>
      )}
    </Modal>
  )
}

/** The star, which is filled when pressed, or the question about a type. */
const Small = ({ label, pressed, onClick }: { label: string; pressed?: boolean; onClick: () => void }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={label}
    aria-pressed={pressed}
    className="flex size-7 items-center justify-center rounded-sm text-muted hover:text-ink max-sm:size-9 aria-pressed:text-accent-content"
  >
    {pressed === undefined ? <Icon name="information-circle" size={20} /> : pressed ? <Icon name="star" size={16} /> : <Icon name="star" className="size-4" />}
  </button>
)

/** The arrow keys go from tile to tile. */
function walk(event: KeyboardEvent<HTMLUListElement>) {
  const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
  const tiles = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-tile]')]
  const at = tiles.indexOf(event.target as HTMLElement)
  if (!by || at < 0) return
  event.preventDefault()
  tiles[at + by]?.focus()
}
