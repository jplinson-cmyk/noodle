import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router'
import { trpc } from '../../app/api.ts'
import { Load, LoginHeader, Markdown, TextLink, Time } from '../../ui/index.ts'

export default function Policy() {
  const id = Number(useParams().id)
  return (
    <Load whole query={useQuery(trpc.accounts.policy.queryOptions({ id }))}>
      {(policy) => (
        <>
          <LoginHeader title={policy.title} />
          <p className="mt-1 text-sm text-muted">
            Version {policy.version}, <Time value={policy.updated_at} />
          </p>
          <Markdown text={policy.body} className="mt-4" />
          <p className="mt-6">
            <TextLink to="/policies">All policies</TextLink>
          </p>
        </>
      )}
    </Load>
  )
}
