import { useQuery } from '@tanstack/react-query'
import { type Answer, trpc } from '../../app/api.ts'
import { Alert, Button, Load, TextLink } from '../../ui/index.ts'

export default function LtiPage({ activityId }: { activityId: number }) {
  const lti = useQuery(trpc.lti.view.queryOptions({ activityId }))
  const activity = useQuery(trpc.core.activity.queryOptions({ activityId }))
  return (
    <Load query={lti}>
      {({ title, tool }) => (
        <section aria-label="External tool" className="space-y-4">
          {tool ? (
            <Tool tool={tool} title={title} url={`/activities/${activityId}/launch`} />
          ) : (
            <Alert tone="warning">
              This tool is not available in this course.{' '}
              {activity.data?.canEdit && (
                <TextLink to={`/activities/${activityId}/edit`} className="underline">
                  Choose another tool
                </TextLink>
              )}
            </Alert>
          )}
        </section>
      )}
    </Load>
  )
}

function Tool({ tool, title, url }: { tool: NonNullable<Answer['lti']['view']['tool']>; title: string; url: string }) {
  const { name, sharesName, sharesEmail, container } = tool
  const told = [sharesName && 'name', sharesEmail && 'e-mail address'].filter(Boolean).join(' and ')
  const inNewTab = container === 'window'
  return (
    <>
      <p className="text-sm text-muted wrap-anywhere">
        This opens {name} on another site. {told ? `It receives your ${told}.` : 'It does not receive your name or e-mail address.'}
      </p>
      {container === 'embed' ? (
        <>
          {/* The sandbox stops the tool from replacing this page. */}
          <iframe
            src={url}
            title={title}
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals allow-storage-access-by-user-activation"
            allow="fullscreen; clipboard-write"
            allowFullScreen
            className="h-[75vh] min-h-96 w-full rounded-md border border-line bg-white"
          />
          <Button size="sm" iconEnd="arrow-top-right-on-square" href={url} target="_blank">
            Open in a new tab
          </Button>
        </>
      ) : (
        <Button
          variant="primary"
          iconEnd={inNewTab ? 'arrow-top-right-on-square' : undefined}
          href={url}
          target={inNewTab ? '_blank' : undefined}
          className="max-w-full wrap-anywhere"
        >
          <span className="min-w-0">
            Open {name}
            {inNewTab && <span className="sr-only"> (opens in a new tab)</span>}
          </span>
        </Button>
      )}
    </>
  )
}
