import { useQuery } from '@tanstack/react-query'
import { trpc } from '../../app/api.ts'
import { Load, LoginHeader, Markdown, TextLink } from '../../ui/index.ts'

export default function Policies() {
  return (
    <>
      <LoginHeader title="Policies" />
      <div className="mt-4">
        <Load query={useQuery(trpc.accounts.policies.queryOptions())} empty={<p className="text-muted">This site has no policies yet.</p>}>
          {(policies) => (
            <ul className="flex flex-col gap-4">
              {policies.map((policy) => (
                <li key={policy.id}>
                  <TextLink to={`/policies/${policy.id}`} className="font-bold">
                    {policy.title}
                  </TextLink>
                  {policy.summary && <Markdown text={policy.summary} className="mt-1" />}
                </li>
              ))}
            </ul>
          )}
        </Load>
      </div>
    </>
  )
}
