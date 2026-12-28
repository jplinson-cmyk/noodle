import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Navigate, useLocation, useSearchParams } from 'react-router'
import { useHashTarget, useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { CourseNav, useCourse } from '../../app/course.tsx'
import { useEditMode } from '../../app/edit-mode.ts'
import { failure } from '../../app/failure.ts'
import { useFrame } from '../../app/frame.tsx'
import { NotFound } from '../../app/problem.tsx'
import { Alert, Button, EmptyState, Load, Loading, PageHeader, Progress, Sortables } from '../../ui/index.ts'
import CourseStatus from '../courses/status.tsx'
import { Bulk, Deleted, Dialogs, Kept, nothingPicked, OtherSections, SectionList } from './around-sections.tsx'
import { CollapseAll, focusMoved, Said } from './controls.tsx'
import { type CourseContents, forgetShared, type Row, type Section, share, useAct, useCollapse, useDrop } from './outline.ts'
import { addSection, PageContext, type Picked, SectionCard } from './section.tsx'

export default function Course() {
  const courseId = useNumber('course')
  const contents = useQuery(trpc.content.course.queryOptions({ courseId }))
  const refused = contents.isError && failure(contents.error).status === 403
  const joins = useQuery(trpc.content.canJoin.queryOptions({ courseId }, { enabled: refused }))
  const canEdit = useCourse(courseId).data?.canEdit
  const wantsToEdit = useEditMode()
  const only = useSearchParams()[0].get('section')
  useFrame({ courseId: contents.data && courseId })
  // With every answer, because a row that moved is drawn in its new place then.
  useEffect(() => {
    if (contents.dataUpdatedAt) focusMoved()
  }, [contents.dataUpdatedAt])

  if (refused && joins.isPending) return <Loading />
  if (refused && joins.data) return <Navigate to={`/courses/${courseId}/join`} replace />
  // Whoever edits needs the course page itself. Until it is known whether they may, nobody is sent away from it.
  if (contents.data?.leadsTo && !(wantsToEdit && canEdit !== false)) return <Navigate to={contents.data.leadsTo} replace />
  return (
    <Load query={contents} whole>
      {(contents) => {
        const alone = only === null ? null : contents.sections.find((section) => String(section.id) === only)
        if (alone === undefined) return <NotFound />
        return <CoursePage key={courseId} courseId={courseId} contents={contents} alone={alone} canEdit={canEdit ?? false} editing={wantsToEdit && canEdit === true} />
      }}
    </Load>
  )
}

const inside = (row: Row): Row[] => row.inside?.activities ?? []

type PageProps = { courseId: number; contents: CourseContents; alone: Section | null; canEdit: boolean; editing: boolean }

function CoursePage({ courseId, contents, alone, canEdit, editing }: PageProps) {
  const { title, code, progress, sections } = contents
  const act = useAct()
  const collapse = useCollapse(courseId, contents.collapsed)
  const [ticked, setTicked] = useState<Picked | null>(null)
  const picked = editing ? ticked : null
  const tools = useQuery(trpc.content.tools.queryOptions({ courseId }, { enabled: editing })).data
  const rows: Row[] = sections.flatMap((section) => section.activities)
  const drop = useDrop(courseId, sections, (id) => rows.some((row) => row.id === id && row.inside))
  useArrivalAtSection(alone?.id)
  useOpenTarget(sections, collapse)
  useHashTarget()
  useReading()

  const whole = editing && !alone
  /** The page lists the sections, and each opens on its own. */
  const lists = contents.oneSection && !alone && !editing
  // An empty General section says nothing, except to whoever wants to fill it.
  const general = sections.filter((section) => section.isGeneral && (section === alone || whole || section.activities.length > 0 || section.summary))
  const all = sections.filter((section) => !section.isGeneral)
  const rest = alone ? all.filter((section) => section === alone) : all
  const closable = alone || lists ? [] : rest.map((section) => section.id)
  const card = (section: Section, index: number) => <SectionCard key={section.id} section={section} index={index} alone={alone !== null} summary={lists} />
  const list = (
    <>
      {general.map(card)}
      {general.length + rest.length === 0 && (
        <EmptyState icon="book-open" title="This course is empty">
          {editing ? 'Add a section to start building it.' : canEdit ? 'Turn on edit mode to start building it.' : 'Your teacher has not added anything yet.'}
        </EmptyState>
      )}
      {lists ? (
        <SectionList courseId={courseId} sections={rest}>
          {rest.map(card)}
        </SectionList>
      ) : (
        rest.map(card)
      )}
    </>
  )

  return (
    <PageContext value={{ courseId, contents, editing, picked, pick: setTicked, collapse, act }}>
      <PageHeader
        title={alone ? alone.title : title}
        breadcrumbs={[{ label: 'My courses', to: '/my/courses' }, { label: code, to: alone && `/courses/${courseId}` }, ...(alone ? [{ label: alone.title }] : [])]}
      />
      <CourseNav courseId={courseId} />
      <Said />
      {contents.isStaff && !contents.isPublished && (
        <Alert tone="warning" className="mb-4">
          This course is hidden from students.
        </Alert>
      )}
      {contents.hasEnded && <Alert className="mb-4">This course has ended. You can still read everything, but not add new work.</Alert>}
      <Kept rows={rows.flatMap((row) => [row, ...inside(row)])} />
      {progress && !alone && <Progress className="mb-4" value={(100 * progress.completed) / progress.tracked} label={`${progress.completed} of ${progress.tracked} done`} />}
      {contents.isLearner && !alone && <CourseStatus courseId={courseId} />}

      {(editing || closable.length > 0) && (
        <div className="mb-2 flex min-h-8 flex-wrap items-center justify-end gap-x-4 gap-y-2">
          {editing && (
            <Button size="sm" variant="ghost" icon="pencil-square" aria-pressed={picked !== null} onClick={() => setTicked(picked ? null : nothingPicked)}>
              Bulk actions
            </Button>
          )}
          <CollapseAll ids={closable} collapse={collapse} />
        </div>
      )}

      {editing ? <Sortables onMove={drop}>{list}</Sortables> : list}

      {whole && (
        <Button className="mt-4 w-full" icon="plus" onClick={() => addSection(act, courseId)}>
          Add section
        </Button>
      )}
      {alone && <OtherSections courseId={courseId} sections={all} alone={alone} />}
      {editing && tools && <Deleted items={tools.deleted} />}
      {picked && <Bulk courseId={courseId} picked={picked} pick={setTicked} />}
      {editing && tools && <Dialogs courseId={courseId} sections={sections} tools={tools} onMoved={() => setTicked((now) => now && nothingPicked)} />}
    </PageContext>
  )
}

/** From one section to another the address changes and the page does not, so the window and the focus go to the top here. */
function useArrivalAtSection(sectionId: number | undefined) {
  const before = useRef(sectionId)
  useEffect(() => {
    if (before.current === sectionId) return
    before.current = sectionId
    if (location.hash) return
    scrollTo(0, 0)
    document.querySelector<HTMLElement>('#main h1')?.focus({ preventScroll: true })
  }, [sectionId])
}

/** The address leads to an activity in a section that is closed: opens it, and goes there once it is on the page. */
function useOpenTarget(sections: Section[], collapse: ReturnType<typeof useCollapse>) {
  const { hash, key } = useLocation()
  const been = useRef<string>(undefined)
  const waits = useRef(false)
  useEffect(() => {
    if (been.current !== key) {
      been.current = key
      const holds = (rows: Row[]): boolean => rows.some((row) => hash === `#activity-${row.id}` || holds(inside(row)))
      const around = sections.filter((section) => holds(section.activities))
      const subsections = around.flatMap((section) => section.activities.flatMap((row) => (row.inside && holds(inside(row)) ? [row.inside] : [])))
      waits.current = collapse.open([...around, ...subsections].map((list) => list.id))
    }
    const target = waits.current ? document.getElementById(hash.slice(1)) : null
    if (!target?.checkVisibility()) return
    waits.current = false
    target.scrollIntoView()
  })
}

/** Tells the course index which section or activity stands where one reads. */
function useReading() {
  useEffect(() => {
    const watcher = new IntersectionObserver(
      (rows) => {
        for (const { isIntersecting, target } of rows) if (isIntersecting) share({ seen: target.id })
      },
      { rootMargin: '-15% 0px -75% 0px' },
    )
    const watch = () => {
      for (const row of document.querySelectorAll('#main [data-outline]')) watcher.observe(row)
    }
    watch()
    // Rows come and go while the page is edited. What is watched already is not watched twice.
    const changes = new MutationObserver(watch)
    const main = document.getElementById('main')
    if (main) changes.observe(main, { childList: true, subtree: true })
    return () => {
      watcher.disconnect()
      changes.disconnect()
      forgetShared()
    }
  }, [])
}
