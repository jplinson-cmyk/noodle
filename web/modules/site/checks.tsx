import { useQuery } from '@tanstack/react-query'
import { trpc } from '../../app/api.ts'
import { Badge, Load, PageHeader, Table, TextLink } from '../../ui/index.ts'
import { adminCrumbs } from './crumbs.ts'

const badges = {
  ok: <Badge tone="success" icon="check-circle" children="OK" />,
  warning: <Badge tone="warning" icon="exclamation-triangle" children="Warning" />,
  critical: <Badge tone="danger" icon="exclamation-circle" children="Critical" />,
}

export default function SecurityChecksPage() {
  const checks = useQuery(trpc.site.checks.queryOptions())
  return (
    <Load query={checks} whole>
      {(checks) => (
        <>
          <PageHeader title="Security checks" breadcrumbs={adminCrumbs('Reports', 'Security checks')} />
          <Table
            label="Security checks"
            head={
              <>
                <th scope="col">Status</th>
                <th scope="col" className="max-sm:hidden">
                  Check
                </th>
                <th scope="col">Details</th>
              </>
            }
          >
            {checks.map(({ key, title, status, detail, url }) => (
              <tr key={key}>
                <td>{badges[status]}</td>
                <th scope="row" className="max-sm:hidden">
                  {title}
                </th>
                <td className="wrap-anywhere">
                  <strong className="block sm:hidden">{title}</strong>
                  {detail}{' '}
                  {url && status !== 'ok' && (
                    <TextLink to={url} aria-label={`Fix this: ${title}`}>
                      Fix this
                    </TextLink>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        </>
      )}
    </Load>
  )
}
