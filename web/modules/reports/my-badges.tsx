import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Button, EmptyState, Load, PageHeader, Pagination, SearchField, TextLink, Time, useList } from '../../ui/index.ts'
import { BadgePicture } from './badge-parts.tsx'

export default function MyBadges() {
  const [{ search, page }, setList] = useList({ search: '', page: 1 })
  const query = useQuery(trpc.reports.myBadges.queryOptions({ search, page }, { placeholderData: keepPreviousData }))
  const show = useMutation(trpc.reports.showBadge.mutationOptions(told))
  return (
    <Load query={query} whole>
      {({ badges, total, perPage }) => (
        <>
          <PageHeader title="My badges" breadcrumbs={[{ label: 'Preferences', to: '/preferences' }, { label: 'My badges' }]} />
          <SearchField label="Search badges" className="mb-6 max-w-sm" value={search} onChange={(search) => setList({ search })} />
          {total === 0 ? (
            <EmptyState icon="trophy" title={search ? 'No badge has this name' : 'No badges yet'} />
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {badges.map(({ id, hash, name, picture, issuer, at, isPublic }) => (
                <li key={id} className="flex flex-col items-center gap-3 rounded-md border border-line bg-surface p-4 text-center">
                  <BadgePicture url={picture} className="size-24" />
                  <div>
                    <h2 className="font-bold wrap-anywhere">
                      <TextLink to={`/badges/${hash}`}>{name}</TextLink>
                    </h2>
                    <p className="text-sm text-muted">{issuer}</p>
                    <p className="text-sm text-muted">
                      <Time value={at} />
                    </p>
                  </div>
                  <Button
                    size="sm"
                    className="mt-auto"
                    icon={isPublic ? 'eye' : 'eye-slash'}
                    busy={show.isPending && show.variables.id === id}
                    onClick={() => show.mutate({ id, isPublic: !isPublic })}
                  >
                    {isPublic ? 'Public: make it private' : 'Private: make it public'}
                    <span className="sr-only">: {name}</span>
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <Pagination page={page} perPage={perPage} total={total} />
        </>
      )}
    </Load>
  )
}
