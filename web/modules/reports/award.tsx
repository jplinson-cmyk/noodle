import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router'
import { trpc } from '../../app/api.ts'
import { Alert, Badge, Load, PageHeader, Time } from '../../ui/index.ts'
import { BadgePicture } from './badge-parts.tsx'

/** A badge that somebody has. Its address is what they show to others. */
export default function Award() {
  const { hash = '' } = useParams()
  const query = useQuery(trpc.reports.award.queryOptions({ hash }))
  return (
    <Load query={query} whole>
      {({ name, picture, isMine, isEnded, to, issuer, at, description, tags, ways }) => (
        <>
          <PageHeader title={name} breadcrumbs={isMine ? [{ label: 'My badges', to: '/badges/mine' }, { label: name }] : undefined} />
          <div className="grid gap-6 md:grid-cols-[12rem_minmax(0,1fr)]">
            <BadgePicture url={picture} className="size-48" />
            <div className="flex min-w-0 flex-col gap-6">
              {isEnded && <Alert>This badge is not given any more. It still counts for people who have it.</Alert>}
              <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[10rem_minmax(0,1fr)] [&_dt]:font-medium">
                <dt>Given to</dt>
                <dd className="wrap-anywhere">{to ?? 'Deleted user'}</dd>
                <dt>Given by</dt>
                <dd className="wrap-anywhere">{issuer}</dd>
                <dt>Date</dt>
                <dd>
                  <Time value={at} />
                </dd>
                <dt>Description</dt>
                <dd className="whitespace-pre-line wrap-anywhere">{description}</dd>
                {tags.length > 0 && (
                  <>
                    <dt>Tags</dt>
                    <dd className="flex flex-wrap gap-1.5">
                      {tags.map((tag) => (
                        <Badge key={tag}>{tag}</Badge>
                      ))}
                    </dd>
                  </>
                )}
                {ways.length > 0 && (
                  <>
                    <dt>How to earn it</dt>
                    <dd>
                      <ul className="flex flex-col gap-1 wrap-anywhere">
                        {ways.map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ul>
                    </dd>
                  </>
                )}
              </dl>
            </div>
          </div>
        </>
      )}
    </Load>
  )
}
