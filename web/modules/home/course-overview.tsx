import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { type CourseChoices, courseFilters, courseLayouts, courseSizes, courseSorts } from '../../../shared/home.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Badge, Block, Button, cx, EmptyState, Icon, Load, Menu, MenuChoice, MenuItem, Pagination, SearchField, TextLink, Time, useList } from '../../ui/index.ts'

type Overview = Answer['home']['courses']
type Course = Overview['courses'][number]

const layoutIcons = { card: 'rectangle-group', list: 'list-bullet', summary: 'bars-3-bottom-left' }

/** The person's courses, as a block of the Dashboard and as the page My courses. */
export default function CourseOverview() {
  const [search, setSearch] = useState('')
  const [{ coursesPage }, go] = useList({ coursesPage: 1 })
  const courses = useQuery(trpc.home.courses.queryOptions({ search, page: Math.max(1, coursesPage) }, { placeholderData: keepPreviousData }))
  const choose = useMutation(trpc.home.chooseCourses.mutationOptions(told))
  const change = (chosen: Partial<CourseChoices>) => {
    go({ coursesPage: 1 })
    choose.mutate(chosen)
  }

  return (
    <Block title="Course overview">
      <Load query={courses}>
        {({ none, chosen, courses: shown, total, page, perPage }) =>
          none ? (
            <EmptyState
              icon="academic-cap"
              title="You are not enrolled in any courses"
              actions={
                <Button to="/courses" variant="primary">
                  Browse courses
                </Button>
              }
            >
              Your courses, deadlines and marks show here once you join one.
            </EmptyState>
          ) : (
            <>
              <div className="mb-4 flex flex-wrap items-center gap-2">
                <Menu
                  align="start"
                  trigger={
                    <Button iconEnd="chevron-down" aria-label={`Show these courses: ${courseFilters[chosen.filter]}`}>
                      {chosen.filter === 'all' ? 'All' : courseFilters[chosen.filter]}
                    </Button>
                  }
                >
                  <MenuChoice value={chosen.filter} onChange={(filter) => change({ filter: filter as CourseChoices['filter'] })} options={courseFilters} />
                </Menu>
                <SearchField
                  label="Search your courses"
                  placeholder="Search"
                  value={search}
                  onChange={(text) => {
                    go({ coursesPage: 1 })
                    setSearch(text)
                  }}
                  className="w-full sm:w-56"
                />
                <Menu
                  trigger={
                    <Button iconEnd="chevron-down" className="sm:ms-auto">
                      {courseSorts[chosen.sort]}
                    </Button>
                  }
                >
                  <MenuChoice value={chosen.sort} onChange={(sort) => change({ sort: sort as CourseChoices['sort'] })} options={courseSorts} />
                </Menu>
                <Menu
                  trigger={
                    <Button icon={layoutIcons[chosen.layout]} iconEnd="chevron-down" className="max-sm:hidden" aria-label={`Layout: ${courseLayouts[chosen.layout]}`}>
                      {courseLayouts[chosen.layout]}
                    </Button>
                  }
                >
                  <MenuChoice value={chosen.layout} onChange={(layout) => change({ layout: layout as CourseChoices['layout'] })} options={courseLayouts} />
                </Menu>
              </div>

              <div className={cx('@container', courses.isPlaceholderData && 'opacity-60')}>
                {shown.length === 0 ? (
                  <EmptyState icon="academic-cap" title="No courses" />
                ) : (
                  <ul
                    className={
                      chosen.layout === 'card'
                        ? 'grid gap-4 @lg:grid-cols-2 @3xl:grid-cols-3 @6xl:grid-cols-4'
                        : 'grid gap-4 sm:flex sm:flex-col sm:gap-0 sm:divide-y sm:divide-line'
                    }
                  >
                    {shown.map((course) => (
                      <CourseItem key={course.id} course={course} isRow={chosen.layout !== 'card'} />
                    ))}
                  </ul>
                )}
              </div>

              {total > 12 && (
                <>
                  <Pagination page={page} perPage={perPage} total={total} name="coursesPage" />
                  <div className="mt-3">
                    <Menu
                      align="start"
                      trigger={
                        <Button size="sm" iconEnd="chevron-down" aria-label={`Courses per page: ${courseSizes[chosen.size]}`}>
                          Show {courseSizes[chosen.size].toLowerCase()}
                        </Button>
                      }
                    >
                      <MenuChoice value={chosen.size} onChange={(size) => change({ size: size as CourseChoices['size'] })} options={courseSizes} />
                    </Menu>
                  </div>
                </>
              )}
            </>
          )
        }
      </Load>
    </Block>
  )
}

/** One course as a card, or beside each other in a row. A phone always gets cards. */
function CourseItem({ course, isRow }: { course: Course; isRow: boolean }) {
  const { id, title, category, cover, isPublished, startsAt, summary, starred, hidden, percent } = course
  const flag = useMutation(trpc.home.flagCourse.mutationOptions(told))
  const hue = (id * 47) % 360
  return (
    <li
      className={cx(
        'relative overflow-clip bg-surface',
        isRow ? 'max-sm:rounded-md max-sm:border max-sm:border-line sm:flex sm:items-center sm:gap-4 sm:py-3' : 'flex flex-col rounded-md border border-line',
      )}
    >
      <TextLink to={`/courses/${id}`} tabIndex={-1} aria-hidden="true" className={cx('block shrink-0 overflow-hidden', isRow ? 'max-sm:h-28 sm:size-20 sm:rounded-sm' : 'h-28')}>
        {cover ? (
          <img src={cover} alt="" loading="lazy" className="size-full object-cover" />
        ) : (
          <span
            className="block size-full"
            style={{ background: `repeating-linear-gradient(${30 + (id % 5) * 30}deg, hsl(${hue} 45% 72%) 0 14px, hsl(${hue} 45% 66%) 14px 28px)` }}
          />
        )}
      </TextLink>
      <div className={cx('flex min-w-0 flex-1 flex-col gap-1', isRow ? 'max-sm:p-4' : 'p-4')}>
        <p className="text-sm wrap-anywhere text-muted">{category}</p>
        <h3 className="text-base font-bold wrap-anywhere">
          {starred && (
            <>
              <Icon name="star" size={16} className="me-1 inline text-accent-content" />
              <span className="sr-only">Starred</span>
            </>
          )}
          <TextLink to={`/courses/${id}`}>{title}</TextLink>
        </h3>
        {!isPublished ? (
          <p>
            <Badge>Hidden from students</Badge>
          </p>
        ) : (
          startsAt && (
            <p className="text-sm text-muted">
              Starts <Time value={startsAt} />
            </p>
          )
        )}
        {summary && <p className="line-clamp-2 text-sm wrap-anywhere max-sm:hidden">{summary}</p>}
        <div className={cx('mt-auto min-h-8 pt-2', !isRow && 'pe-10')}>
          {percent !== null && (
            <div className={cx(isRow && 'max-sm:pe-10 sm:max-w-64')}>
              <div className="strand" role="progressbar" aria-label={`Progress in ${title}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
                <div className="strand-done" style={{ width: `${percent}%` }} />
              </div>
              <p className="mt-1 text-sm">{percent}% complete</p>
            </div>
          )}
        </div>
      </div>
      <div className={isRow ? 'max-sm:absolute max-sm:end-2 max-sm:bottom-2' : 'absolute end-2 bottom-2'}>
        <Menu trigger={<Button size="sm" variant="ghost" icon="ellipsis-vertical" aria-label={`Actions for ${title}`} />}>
          <MenuItem icon="star" onSelect={() => flag.mutate({ courseId: id, starred: !starred })}>
            {starred ? 'Unstar this course' : 'Star this course'}
          </MenuItem>
          <MenuItem icon={hidden ? 'eye' : 'eye-slash'} onSelect={() => flag.mutate({ courseId: id, hidden: !hidden })}>
            {hidden ? 'Restore to view' : 'Remove from view'}
          </MenuItem>
        </Menu>
      </div>
    </li>
  )
}
