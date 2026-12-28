import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router'
import { badgeStatuses } from '../../../shared/reports.ts'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { Badge, Button, EmptyState, Load, Table, TextLink } from '../../ui/index.ts'
import { BadgeHeader, BadgePicture, listOf } from './badge-parts.tsx'

const tones = { draft: 'neutral', active: 'success', inactive: 'warning' } as const

/** The badges of a course at /courses/:course/badges, those of the site at /admin/badges. */
export default function Badges() {
  const inCourse = useParams().course !== undefined
  const course = useNumber('course')
  const query = useQuery(trpc.reports.badges.queryOptions({ courseId: inCourse ? course : null }))
  return (
    <Load query={query} whole>
      {({ course, manages, badges }) => (
        <>
          <BadgeHeader
            course={course}
            actions={
              manages && (
                <Button variant="primary" to={`${listOf(course)}/create`}>
                  Add a new badge
                </Button>
              )
            }
          />
          {badges.length === 0 ? (
            <EmptyState icon="trophy" title="There are no badges here yet" />
          ) : (
            <Table
              label="Badges"
              rows
              head={
                <tr className="max-md:hidden">
                  <th scope="col">Name</th>
                  <th scope="col">How to earn it</th>
                  {manages && (
                    <>
                      <th scope="col">Status</th>
                      <th scope="col">Recipients</th>
                    </>
                  )}
                  <th scope="col">Yours</th>
                </tr>
              }
            >
              {badges.map(({ id, name, description, picture, ways, own, details }) => (
                // On a phone each badge is a card.
                <tr key={id} className="max-md:block max-md:py-2">
                  <th scope="row" className="max-md:block max-md:py-1">
                    <span className="flex items-center gap-3">
                      <BadgePicture url={picture} className="size-10" />
                      <span className="min-w-0 md:min-w-40">
                        {manages ? (
                          <TextLink to={`/badges/${id}/edit`} className="font-medium wrap-anywhere">
                            {name}
                          </TextLink>
                        ) : (
                          <span className="font-medium wrap-anywhere">{name}</span>
                        )}
                        <span className="block text-sm wrap-anywhere text-muted">{description}</span>
                      </span>
                    </span>
                  </th>
                  <td className="wrap-anywhere max-md:block max-md:py-1">
                    {ways.map((line) => (
                      <p key={line}>{line}</p>
                    ))}
                  </td>
                  {details && (
                    <>
                      <td className="max-md:inline-block max-md:py-1">
                        <Badge tone={tones[details.status]}>{badgeStatuses[details.status]}</Badge>
                      </td>
                      <td className="tabular-nums max-md:inline-block max-md:py-1">
                        <span className="text-muted md:hidden">Recipients: </span>
                        {details.recipients}
                      </td>
                    </>
                  )}
                  <td className="whitespace-nowrap max-md:block max-md:py-1">
                    <span className="text-muted md:hidden">Yours: </span>
                    {own ? <TextLink to={`/badges/${own}`}>You have it</TextLink> : <span className="text-muted">Not yet</span>}
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </>
      )}
    </Load>
  )
}
