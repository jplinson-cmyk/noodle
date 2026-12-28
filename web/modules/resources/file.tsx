import { useQuery } from '@tanstack/react-query'
import { trpc } from '../../app/api.ts'
import { Alert, Icon, Load, TextLink } from '../../ui/index.ts'
import { FileFacts, Player } from './parts.tsx'

export default function File({ activityId }: { activityId: number }) {
  const query = useQuery(trpc.resources.file.queryOptions({ activityId }))
  return (
    <Load query={query}>
      {({ title, shown }) => {
        if (!shown) return <Alert tone="warning">This file is missing.</Alert>
        const { file, display, facts } = shown
        const downloads = display === 'download'
        return (
          <div className="space-y-4">
            {display === 'embed' && <Player file={file} label={title} />}
            <p>
              <TextLink href={downloads ? `${file.url}/download` : file.url} newTab={display === 'embed' || display === 'popup'} className="inline-flex items-center gap-2">
                <Icon name={downloads ? 'arrow-down-tray' : file.icon} size={20} className="shrink-0" />
                <span className="min-w-0 wrap-anywhere">
                  {downloads ? 'Download' : 'Open'} {file.name}
                </span>
              </TextLink>
            </p>
            {facts && <FileFacts facts={facts} />}
          </div>
        )
      }}
    </Load>
  )
}
