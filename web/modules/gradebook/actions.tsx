import { useMutation } from '@tanstack/react-query'
import { trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { MenuItem, toast } from '../../ui/index.ts'

const done = (message: string) => ({ ...told, onSuccess: () => toast(message, 'success') })

type Column = { id: number; title: string; activityId: number | null; isReleased: boolean; isLocked: boolean }

/** What a teacher does with a grade item, in the menu of its column and of its row in the setup. */
export function ItemActions({ courseId, item, onEdit }: { courseId: number; item: Column; onEdit: () => void }) {
  return (
    <>
      <MenuItem icon="pencil-square" onSelect={onEdit}>
        Edit grade item
      </MenuItem>
      {item.activityId !== null && (
        <MenuItem icon="cog-6-tooth" to={`/activities/${item.activityId}/edit`}>
          Edit settings
        </MenuItem>
      )}
      <Release courseId={courseId} rowKey={`item-${item.id}`} isReleased={item.isReleased} question={`Release the marks for ${item.title}? Students with a mark are told.`} />
      <Lock courseId={courseId} rowKey={`item-${item.id}`} isLocked={item.isLocked} />
    </>
  )
}

type Row = { courseId: number; rowKey: string }

export function Release({
  courseId,
  rowKey,
  isReleased,
  question,
  inside,
}: Row & { isReleased: boolean; question: string /** The words for a whole category. */; inside?: boolean }) {
  const release = useMutation(trpc.gradebook.release.mutationOptions(done(isReleased ? 'Marks hidden from students.' : 'Marks released.')))
  const act = () => release.mutate({ courseId, key: rowKey, on: !isReleased })
  return isReleased ? (
    <MenuItem icon="eye-slash" onSelect={act}>
      {inside ? 'Hide everything inside' : 'Hide marks from students'}
    </MenuItem>
  ) : (
    <MenuItem icon="eye" confirm={question} onSelect={act}>
      {inside ? 'Release everything inside' : 'Release marks'}
    </MenuItem>
  )
}

export function Lock({ courseId, rowKey, isLocked, inside }: Row & { isLocked: boolean; inside?: boolean }) {
  const lock = useMutation(trpc.gradebook.lock.mutationOptions(done(isLocked ? 'Grades unlocked.' : 'Grades locked.')))
  return (
    <MenuItem icon={isLocked ? 'lock-open' : 'lock-closed'} onSelect={() => lock.mutate({ courseId, key: rowKey, on: !isLocked })}>
      {`${isLocked ? 'Unlock' : 'Lock'} ${inside ? 'everything inside' : 'grades'}`}
    </MenuItem>
  )
}

/** Only for items without an activity. */
export function DeleteItem({ courseId, item }: { courseId: number; item: { id: number; title: string } }) {
  const remove = useMutation(trpc.gradebook.deleteItem.mutationOptions(done('Grade item deleted.')))
  return (
    <MenuItem icon="trash" danger confirm={`Delete ${item.title}? Its marks leave the gradebook and every total.`} onSelect={() => remove.mutate({ courseId, itemId: item.id })}>
      Delete grade item
    </MenuItem>
  )
}
