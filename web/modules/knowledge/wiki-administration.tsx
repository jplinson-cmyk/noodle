import { useMutation, useQuery } from '@tanstack/react-query'
import { trpc } from '../../app/api.ts'
import { Button, Heading, Load, Table, Time } from '../../ui/index.ts'
import { act } from './act.ts'
import { PageLink, type Tab } from './wiki-parts.tsx'

/** Staff take pages away here and bring them back. */
export function Administration({ at }: Tab) {
  const here = { activityId: at.activityId, space: at.space }
  const query = useQuery(trpc.knowledge.wiki.administration.queryOptions(here))
  const remove = useMutation(trpc.knowledge.wiki.removePage.mutationOptions(act('Page removed.')))
  const restore = useMutation(trpc.knowledge.wiki.restorePage.mutationOptions(act('Page restored.')))
  return (
    <Load query={query}>
      {({ pages, removed }) => (
        <div className="space-y-6">
          <section className="space-y-3">
            <Heading level={3}>Pages</Heading>
            {pages.length === 0 ? (
              <p className="text-muted">This wiki has no pages yet.</p>
            ) : (
              <Table
                label="Pages"
                head={
                  <>
                    <th scope="col">Page</th>
                    <th scope="col">Versions</th>
                    <th scope="col">Last changed</th>
                    <th scope="col">Actions</th>
                  </>
                }
              >
                {pages.map(({ id, title, number, writer, written_at }) => (
                  <tr key={id}>
                    <th scope="row">
                      <PageLink at={at} title={title} />
                    </th>
                    <td>{number}</td>
                    <td>
                      {writer}, <Time value={written_at} />
                    </td>
                    <td>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Remove ${title}`}
                        confirm="Remove this page? You can restore it here later."
                        busy={remove.isPending && remove.variables.pageId === id}
                        onClick={() => remove.mutate({ ...here, pageId: id })}
                      >
                        Remove
                      </Button>
                    </td>
                  </tr>
                ))}
              </Table>
            )}
          </section>
          {removed.length > 0 && (
            <section className="space-y-3">
              <Heading level={3}>Removed pages</Heading>
              <Table
                label="Removed pages"
                head={
                  <>
                    <th scope="col">Page</th>
                    <th scope="col">Removed</th>
                    <th scope="col">Actions</th>
                  </>
                }
              >
                {removed.map(({ id, title, deleted_at }) => (
                  <tr key={id}>
                    <th scope="row" className="wrap-anywhere">
                      {title}
                    </th>
                    <td>
                      <Time value={deleted_at} />
                    </td>
                    <td>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Restore ${title}`}
                        busy={restore.isPending && restore.variables.pageId === id}
                        onClick={() => restore.mutate({ ...here, pageId: id })}
                      >
                        Restore
                      </Button>
                    </td>
                  </tr>
                ))}
              </Table>
            </section>
          )}
        </div>
      )}
    </Load>
  )
}
