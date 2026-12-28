import { useQuery } from '@tanstack/react-query'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { Badge, Card, cx, Heading, Icon, Time } from '../../ui/index.ts'
import { CoursePage } from './parts.tsx'
import { CompleteButton } from './status.tsx'

export default function MyCompletion() {
  const courseId = useNumber('course')
  const mine = useQuery(trpc.courses.myCompletion.queryOptions({ courseId }))
  return (
    <CoursePage title="Course completion" query={mine}>
      {({ completedAt, match, parts, asks }) => (
        <Card className="max-w-2xl space-y-4">
          <p className="flex flex-wrap items-center gap-2">
            <span className="font-medium">Status</span>
            {completedAt ? (
              <>
                <Badge tone="success">Complete</Badge>
                <Time value={completedAt} />
              </>
            ) : (
              <Badge>{parts.some((part) => part.isMet) ? 'In progress' : 'Not yet started'}</Badge>
            )}
          </p>
          <div>
            <Heading>{match === 'any' ? 'One of these is needed' : 'All of these are needed'}</Heading>
            <ul className="mt-2 space-y-2">
              {parts.map(({ key, label, isMet }) => (
                <li key={key} className="flex items-start gap-2">
                  <Icon name={isMet ? 'check-circle' : 'minus-circle'} size={20} className={cx('mt-0.5', isMet ? 'text-success' : 'text-muted')} />
                  <span className="min-w-0 wrap-anywhere">
                    {label} <span className="text-sm text-muted">{isMet ? 'Done' : 'To do'}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
          {asks && <CompleteButton courseId={courseId} variant="primary" />}
        </Card>
      )}
    </CoursePage>
  )
}
