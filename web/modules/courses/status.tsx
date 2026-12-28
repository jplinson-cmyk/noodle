import { useMutation, useQuery } from '@tanstack/react-query'
import { trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Badge, Button, type ButtonProps, toast } from '../../ui/index.ts'

/** For the top of the course page: whether a student has finished the course, and the button to say so. Nothing for anybody else. */
export default function CourseStatus({ courseId }: { courseId: number }) {
  const { data } = useQuery(trpc.courses.status.queryOptions({ courseId }))
  if (!data?.isFinished && !data?.asks) return null
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3">
      {data.isFinished && <Badge tone="success">Course complete</Badge>}
      {data.asks && <CompleteButton courseId={courseId} size="sm" />}
    </div>
  )
}

export function CompleteButton({ courseId, ...look }: { courseId: number } & ButtonProps) {
  const complete = useMutation(trpc.courses.complete.mutationOptions({ ...told, onSuccess: () => toast('You marked this course as complete.', 'success') }))
  return (
    <Button {...look} busy={complete.isPending} confirm="Mark this course as complete? You cannot take this back." onClick={() => complete.mutate({ courseId })}>
      Mark course complete
    </Button>
  )
}
