import { useQuery } from '@tanstack/react-query'
import { trpc } from '../../app/api.ts'
import { Alert, Icon, Load, TextLink } from '../../ui/index.ts'

export default function Link({ activityId }: { activityId: number }) {
  const link = useQuery(trpc.resources.link.queryOptions({ activityId }))
  return (
    <Load query={link}>
      {({ link }) => {
        if (!link) return <Alert tone="warning">This address is missing.</Alert>
        if (link.display === 'embed')
          return (
            <div className="space-y-4">
              {/* The sandbox keeps the other website from moving this page somewhere else. */}
              <iframe
                src={link.embedUrl}
                title="The website of this activity"
                allow="fullscreen; picture-in-picture"
                allowFullScreen
                loading="lazy"
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-presentation"
                referrerPolicy="strict-origin-when-cross-origin"
                className="h-[70vh] w-full rounded-md border border-line bg-surface"
              />
              <p>
                Nothing shown? This website may not allow it.{' '}
                <TextLink href={link.url} newTab rel="noopener noreferrer">
                  Open it in a new tab
                </TextLink>
              </p>
            </div>
          )
        return (
          <p>
            <TextLink href={link.url} newTab={link.display !== 'open'} rel="noopener noreferrer" className="inline-flex items-center gap-2">
              <Icon name="arrow-top-right-on-square" size={20} />
              <span className="break-all">Open {link.url}</span>
            </TextLink>
          </p>
        )
      }}
    </Load>
  )
}
