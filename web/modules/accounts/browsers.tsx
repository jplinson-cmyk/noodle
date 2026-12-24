import { useMutation, useQuery } from '@tanstack/react-query'
import { trpc } from '../../app/api.ts'
import { failure } from '../../app/failure.ts'
import { Badge, Button, Load, PageHeader, Table, Time, toast } from '../../ui/index.ts'

export default function Browsers() {
  const logOut = useMutation(
    trpc.accounts.logOutBrowser.mutationOptions({
      onSuccess: () => toast('That browser is logged out.'),
      onError: (error) => toast(failure(error).message, 'danger'),
    }),
  )
  return (
    <>
      <PageHeader title="Browser sessions" breadcrumbs={[{ label: 'Preferences', to: '/user/preferences' }, { label: 'Browser sessions' }]}>
        Places where you are logged in now. Log out any you do not know, then change your password.
      </PageHeader>
      <Load whole query={useQuery(trpc.accounts.browsers.queryOptions())}>
        {(browsers) => (
          <Table
            label="Browser sessions"
            head={
              <>
                <th scope="col">Browser</th>
                <th scope="col">Address</th>
                <th scope="col">Last used</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </>
            }
          >
            {browsers.map(({ id, label, ip, seenAt, current }) => (
              <tr key={id}>
                <th scope="row">{label}</th>
                <td>{ip}</td>
                <td>
                  <Time value={seenAt} />
                </td>
                <td>
                  {current ? (
                    <Badge tone="success">This browser</Badge>
                  ) : (
                    <Button size="sm" busy={logOut.isPending && logOut.variables.id === id} aria-label={`Log out: ${label}`} onClick={() => logOut.mutate({ id })}>
                      Log out
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Load>
    </>
  )
}
