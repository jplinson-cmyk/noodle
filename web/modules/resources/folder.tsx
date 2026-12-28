import { useQuery } from '@tanstack/react-query'
import { trpc } from '../../app/api.ts'
import { useCourse } from '../../app/course.tsx'
import { Button, Card, EmptyState, Load } from '../../ui/index.ts'
import { FolderTree } from './parts.tsx'

export default function Folder({ activityId, courseId }: { activityId: number; courseId: number }) {
  const folder = useQuery(trpc.resources.folder.queryOptions({ activityId }))
  const canEdit = useCourse(courseId).data?.canEdit ?? false
  const edit = `/activities/${activityId}/files`
  return (
    <Load query={folder}>
      {({ files, showExpanded, showDownload }) =>
        files.length === 0 ? (
          <EmptyState
            icon="folder-open"
            title="This folder is empty"
            actions={
              canEdit && (
                <Button variant="primary" to={edit}>
                  Add files
                </Button>
              )
            }
          />
        ) : (
          <div className="space-y-4">
            <Card>
              <FolderTree files={files} expanded={showExpanded} />
            </Card>
            <div className="flex flex-wrap gap-2">
              {showDownload && (
                <Button icon="arrow-down-tray" href={`${edit}/download`}>
                  Download folder
                </Button>
              )}
              {canEdit && <Button to={edit}>Edit files</Button>}
            </div>
          </div>
        )
      }
    </Load>
  )
}
