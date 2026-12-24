import { useQuery } from '@tanstack/react-query'
import { useHashTarget, useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { CourseNav, useCourse } from '../../app/course.tsx'
import { useEditMode } from '../../app/edit-mode.ts'
import { useFrame } from '../../app/frame.tsx'
import { ActivityIcon, Alert, Badge, Button, cx, EmptyState, Load, Markdown, Menu, MenuItem, PageHeader, Progress, TextLink } from '../../ui/index.ts'
import { Completion, Restricted } from './parts.tsx'

type CourseContents = Answer['content']['course']
type Section = CourseContents['sections'][number]
type Row = Section['activities'][number]

export default function Course() {
  const courseId = useNumber('course')
  const contents = useQuery(trpc.content.course.queryOptions({ courseId }))
  const canEdit = useCourse(courseId).data?.canEdit ?? false
  const editing = useEditMode() && canEdit
  useFrame({ courseId: contents.data && courseId })
  useHashTarget()
  return (
    <Load query={contents} whole>
      {({ title, code, isPublished, hasEnded, progress, offered, sections }) => {
        // An empty General section says nothing, except to whoever wants to fill it.
        const shown = sections.filter((section) => editing || !section.isGeneral || section.activities.length > 0 || section.summary)
        return (
          <>
            <PageHeader title={title} breadcrumbs={[{ label: 'My courses', to: '/my/courses' }, { label: code }]} />
            <CourseNav courseId={courseId} />
            {!isPublished && (
              <Alert tone="warning" className="mb-4">
                This course is hidden from students.
              </Alert>
            )}
            {hasEnded && <Alert className="mb-4">This course has ended. You can still read everything, but not add new work.</Alert>}
            {progress && <Progress className="mb-4" value={(100 * progress.completed) / progress.tracked} label={`${progress.completed} of ${progress.tracked} done`} />}
            {shown.map((section) => (
              <SectionCard key={section.id} section={section} courseId={courseId} offered={editing ? offered : null} />
            ))}
            {shown.length === 0 && (
              <EmptyState icon="book-open" title="This course is empty">
                {canEdit ? 'Turn on edit mode to start building it.' : 'Your teacher has not added anything yet.'}
              </EmptyState>
            )}
          </>
        )
      }}
    </Load>
  )
}

function SectionCard({ section, courseId, offered }: { section: Section; courseId: number; offered: CourseContents['offered'] | null }) {
  const id = `section-${section.id}`
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className={cx(
        'card mb-4 scroll-mt-20 rounded-2xl border border-line target:border-accent',
        section.isVisible ? 'bg-surface' : 'bg-sunk',
        section.isCurrent && 'border-s-4 border-s-accent',
      )}
    >
      <div className="p-4">
        <h2 id={`${id}-title`} className={cx('text-2xl/[1.8125rem] font-bold wrap-anywhere', section.isGeneral && !offered && 'sr-only')}>
          {section.title}
        </h2>
        {!section.isVisible && <Badge icon="eye-slash">Hidden from students</Badge>}
        <Restricted reasons={section.reasons} locked={section.isLocked} />
        {section.summary && <Markdown text={section.summary} className="mt-2" />}
      </div>
      {(section.activities.length > 0 || offered) && (
        <div className="rounded-b-2xl border-t border-line bg-sunk px-3 pt-1 pb-4 sm:px-4">
          <Rows rows={section.activities} />
          {offered && (
            <Menu
              align="start"
              trigger={
                <Button size="sm" icon="plus" className="mt-3 w-full">
                  Activity or resource<span className="sr-only"> in {section.title}</span>
                </Button>
              }
            >
              {offered.map((type) => (
                <MenuItem key={type.key} icon={type.icon} to={`/courses/${courseId}/sections/${section.id}/activities/create/${type.key}`}>
                  {type.label}
                </MenuItem>
              ))}
            </Menu>
          )}
        </div>
      )}
    </section>
  )
}

const Rows = ({ rows }: { rows: (Omit<Row, 'inside'> & { inside?: Row['inside'] })[] }) => (
  <ul className="mt-3 space-y-2">
    {rows.map(({ inside = [], ...row }) => (
      <li
        key={row.id}
        id={`activity-${row.id}`}
        style={row.indent ? { marginInlineStart: `${row.indent * 1.5}rem` } : undefined}
        className={cx(
          'scroll-mt-20 rounded-md border p-3 target:border-accent',
          row.completion?.done ? 'border-success-line' : 'border-line',
          row.link && 'hover:border-line-strong',
          row.link && row.isVisible && 'bg-surface',
        )}
      >
        <div className="flex flex-wrap items-start gap-2 sm:flex-nowrap sm:gap-3">
          <ActivityIcon icon={row.type.icon} category={row.type.category} />
          <div className="min-w-0 flex-1 basis-40 self-center">
            <div className="wrap-anywhere">
              <span className="sr-only">{row.type.label}: </span>
              {row.link ? (
                <TextLink {...(row.link.isPage ? { to: row.link.url } : { href: row.link.url })} newTab={row.link.newTab}>
                  {row.title}
                </TextLink>
              ) : (
                row.title
              )}
            </div>
            {!row.isVisible && <Badge icon="eye-slash">Hidden from students</Badge>}
            {row.intro && <Markdown text={row.intro} className="mt-2" />}
            <Restricted reasons={row.reasons} locked={row.isLocked} />
          </div>
          <div className="ms-auto flex min-h-12 shrink-0 items-center">
            <Completion activityId={row.id} title={row.title} completion={row.completion} />
          </div>
        </div>
        {inside.length > 0 && <Rows rows={inside} />}
      </li>
    ))}
  </ul>
)
