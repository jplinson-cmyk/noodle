import { type ComponentType, type ReactNode, Suspense } from 'react'
import { Link, useNavigate } from 'react-router'
import { type Answer, api } from '../../app/api.ts'
import { lazily } from '../../app/module.ts'
import { Alert, Button, cx, Icon, Loading, Select, StickyFooter, toast } from '../../ui/index.ts'
import { modules } from '../index.ts'
import { Chooser } from './chooser.tsx'
import { MoveDialog, SectionSettings } from './dialogs.tsx'
import { type Row, type Section, share, useAct, useShared } from './outline.ts'
import type { Picked } from './section.tsx'

/** The parts of the course page above and below the sections. */

type Tools = Answer['content']['tools']

/** The hook sectionList: a module draws the sections of a course in its own way, where the page only lists them. It decides by itself, and else shows its children. */
type SectionListScreen = () => Promise<{ default: ComponentType<{ courseId: number; sections: Section[]; children: ReactNode }> }>
const sectionLists = modules.flatMap((module) => (module.places as { sectionList?: SectionListScreen } | undefined)?.sectionList ?? [])

export const SectionList = ({ children, ...rest }: { courseId: number; sections: Section[]; children: ReactNode }): ReactNode =>
  sectionLists.reduceRight<ReactNode>((list, load) => {
    const Own = lazily(load)
    return (
      <Suspense fallback={<Loading />}>
        <Own {...rest}>{list}</Own>
      </Suspense>
    )
  }, children)

const reasons = {
  inside: 'It still has activities in it. Move or delete them first.',
  missing: 'Its add-on is turned off or not installed, so Noodle cannot see whether it holds work.',
  work: 'It already holds work, posts or marks.',
}

/** An activity that was not deleted, and what to do instead. */
export function Kept({ rows }: { rows: Row[] }) {
  const act = useAct()
  const kept = useShared('kept')
  const row = kept && rows.find((row) => row.id === kept.id)
  if (!row) return null
  const hide = async () => {
    await api.content.changeActivity.mutate({ activityId: row.id, is_visible: false })
    share({ kept: null })
  }
  return (
    <Alert tone="warning" role="alert" className="mb-4">
      <p className="font-bold">{row.title} was not deleted</p>
      <p>
        {reasons[kept.because]} {row.isVisible ? 'You can hide it instead: students stop seeing it and nothing is lost.' : 'It is hidden, so students cannot see it.'}
      </p>
      {row.isVisible && (
        <Button size="sm" className="mt-2" onClick={() => act(hide)}>
          Hide it
        </Button>
      )}
    </Alert>
  )
}

/** Under a section shown on its own: the ones before and after it, and a list to jump to any other. */
export function OtherSections({ courseId, sections, alone }: { courseId: number; sections: Section[]; alone: Section }) {
  const navigate = useNavigate()
  // -1 for General, which comes before the first one.
  const at = sections.indexOf(alone)
  const url = (section: Section) => `/courses/${courseId}?section=${section.id}`
  const link = (section: Section | undefined, isNext: boolean) => {
    if (!section) return null
    const arrow = <Icon name={isNext ? 'chevron-right' : 'chevron-left'} size={20} className="rtl:rotate-180" />
    return (
      <Link
        to={url(section)}
        rel={isNext ? 'next' : 'prev'}
        className={cx('flex min-h-11 items-center gap-1 rounded-sm text-accent-content hover:underline', isNext && 'justify-end text-end')}
      >
        {!isNext && arrow}
        <span className="min-w-0 truncate">
          <span className="sr-only">{isNext ? 'Next section: ' : 'Previous section: '}</span>
          {section.title}
        </span>
        {isNext && arrow}
      </Link>
    )
  }
  const others = sections.filter((section) => section !== alone).map((section) => ({ value: url(section), label: section.title }))
  return (
    <nav aria-label="Other sections" className="mt-4 grid items-center gap-3 sm:grid-cols-3">
      <div className="min-w-0">{link(sections[at - 1], false)}</div>
      <Select
        label="Jump to a section"
        hideLabel
        size="sm"
        empty="Jump to..."
        value=""
        options={[{ value: `/courses/${courseId}`, label: 'Main course page' }, ...others]}
        onChange={(to: string | null) => to && navigate(to)}
      />
      <div className="min-w-0">{link(sections[at + 1], true)}</div>
    </nav>
  )
}

export function Deleted({ items }: { items: Tools['deleted'] }) {
  const act = useAct()
  if (items.length === 0) return null
  const restore = ({ kind, id, title }: Tools['deleted'][number]) =>
    act(async () => {
      await (kind === 'section' ? api.content.restoreSection.mutate({ sectionId: id }) : api.content.restoreActivity.mutate({ activityId: id }))
      share({ said: `${title} restored.` })
    })
  return (
    <details className="mt-8 rounded-md border border-line bg-surface p-4">
      <summary className="cursor-pointer font-bold">Deleted items ({items.length})</summary>
      <ul className="mt-3 divide-y divide-line">
        {items.map((item) => (
          <li key={`${item.kind} ${item.id}`} className="flex items-center justify-between gap-3 py-2">
            <span className="min-w-0 wrap-anywhere">
              {item.title} <span className="text-sm text-muted">({item.label})</span>
            </span>
            <Button size="sm" aria-label={`Restore ${item.title}`} onClick={() => restore(item)}>
              Restore
            </Button>
          </li>
        ))}
      </ul>
    </details>
  )
}

// ---- Bulk actions and dialogs

export const nothingPicked: Picked = { kind: 'activity', ids: [] }

/** The row at the bottom of the window with what can be done with everything that is ticked. */
export function Bulk({ courseId, picked, pick }: { courseId: number; picked: Picked; pick: (picked: Picked | null) => void }) {
  const act = useAct()
  const { kind, ids } = picked
  const what = { courseId, kind, ids }

  /** left: how many stayed as they were, with the words for one and for more. */
  const done = (left = 0, one = '', more = '') => {
    if (left > 0) toast(left === 1 ? `1 item ${one}` : `${left} items ${more}`, 'info')
    pick(nothingPicked)
  }
  const show = (is_visible: boolean) => () =>
    act(async () => {
      await api.content.showPicked.mutate({ ...what, is_visible })
      done()
    })
  const duplicate = () =>
    act(async () => {
      const { left } = await api.content.duplicatePicked.mutate(what)
      done(left, 'was not copied, because it is not available at the moment.', 'were not copied, because they are not available at the moment.')
    })
  const remove = () =>
    act(async () => {
      const { kept } = await api.content.deletePicked.mutate(what)
      done(kept, 'was kept because it still holds work or activities.', 'were kept because they still hold work or activities.')
    })

  const button = { size: 'sm', variant: 'ghost', disabled: ids.length === 0 } as const
  return (
    <StickyFooter>
      <section aria-label="Bulk actions" className="flex w-full flex-wrap items-center gap-2">
        <span role="status">{ids.length} selected</span>
        <Button size="sm" variant="ghost" icon="x-mark" className="me-auto" aria-label="Close bulk actions" onClick={() => pick(null)} />
        <Button {...button} icon="eye" onClick={show(true)}>
          Show
        </Button>
        <Button {...button} icon="eye-slash" onClick={show(false)}>
          Hide
        </Button>
        <Button {...button} icon="document-duplicate" onClick={duplicate}>
          Duplicate
        </Button>
        <Button {...button} icon="arrows-up-down" onClick={() => share({ dialog: { kind: 'move', what: kind, ids } })}>
          Move
        </Button>
        <Button {...button} icon="trash" onClick={remove} confirm="Delete everything you selected? You can restore it later.">
          Delete
        </Button>
      </section>
    </StickyFooter>
  )
}

export function Dialogs({ courseId, sections, tools, onMoved }: { courseId: number; sections: Section[]; tools: Tools; onMoved: () => void }) {
  const dialog = useShared('dialog')
  const close = () => share({ dialog: null })
  if (dialog?.kind === 'add') return <Chooser courseId={courseId} sectionId={dialog.sectionId} nested={dialog.nested} tools={tools} onClose={close} />
  if (dialog?.kind === 'move') return <MoveDialog courseId={courseId} sections={sections} moving={dialog} onClose={close} onMoved={onMoved} />
  if (dialog?.kind === 'settings') return <SectionSettings sectionId={dialog.sectionId} onClose={close} />
  return null
}
