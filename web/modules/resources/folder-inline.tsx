import { Button } from '../../ui/index.ts'
import { FolderTree, useOnCoursePage } from './parts.tsx'

/** Only when the folder is set to show its files on the course page. */
export default function FolderOnCoursePage({ activityId, courseId }: { activityId: number; courseId: number }) {
  const folder = useOnCoursePage(courseId).data?.folders.find((one) => one.id === activityId)
  if (!folder?.files.length) return null
  return (
    <div className="mt-2 rounded-md border border-line p-3">
      <FolderTree files={folder.files} expanded={folder.showExpanded} />
      {folder.showDownload && (
        <Button size="sm" icon="arrow-down-tray" className="mt-3" href={`/activities/${activityId}/files/download`} aria-label={`Download folder ${folder.title}`}>
          Download folder
        </Button>
      )}
    </div>
  )
}
