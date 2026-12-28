import { Load } from '../../ui/index.ts'
import { Prose } from '../content/parts.tsx'
import { Player, useOnCoursePage } from './parts.tsx'

/** A text and media area. */
export default function LabelOnCoursePage({ activityId, courseId }: { activityId: number; courseId: number }) {
  return (
    <Load query={useOnCoursePage(courseId)} loading={false}>
      {({ labels }) => {
        const label = labels.find((one) => one.id === activityId)
        return (
          label && (
            <div className="space-y-4">
              {label.text && <Prose courseId={courseId} text={label.text} />}
              {label.media.map((file) => (
                <Player key={file.id} file={file} label={label.title} />
              ))}
            </div>
          )
        )
      }}
    </Load>
  )
}
