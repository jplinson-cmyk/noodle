import { useMutation } from '@tanstack/react-query'
import { isUnfinished } from '../../../shared/backups.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Badge, Button, Table, Time, toast } from '../../ui/index.ts'

export type Backup = Answer['backups']['list']['backups'][number]

/** For useQuery: asks again while one is being made. */
export const whileMaking = {
  refetchInterval: (query: { state: { data?: { backups: Backup[] } } }) => (query.state.data?.backups.some((backup) => isUnfinished(backup.status)) ? 5000 : (false as const)),
}

/** withCourse adds the course. On a phone the date and what it holds stand under each other. */
export function BackupTable({ label, backups, canRestore, withCourse }: { label: string; backups: Backup[]; canRestore: boolean; withCourse?: boolean }) {
  const remove = useMutation(trpc.backups.delete.mutationOptions({ ...told, onSuccess: () => toast('Backup deleted.', 'success') }))
  const folds = withCourse ? 'max-md:hidden' : 'max-sm:hidden'
  const underneath = withCourse ? 'md:hidden' : 'sm:hidden'
  return (
    <Table
      label={label}
      head={
        <>
          {withCourse && <th scope="col">Course</th>}
          <th scope="col" className={withCourse ? folds : undefined}>
            Date
          </th>
          <th scope="col" className={folds}>
            Made by
          </th>
          <th scope="col" className={folds}>
            Contents
          </th>
          <th scope="col">Size</th>
          <th scope="col">Actions</th>
        </>
      }
    >
      {backups.map((backup) => (
        <tr key={backup.id}>
          {withCourse && (
            <th scope="row" className="font-normal wrap-anywhere md:min-w-40">
              {backup.title} {backup.isDeleted && <Badge tone="danger">Deleted</Badge>}
              <span className={`block text-sm text-muted ${underneath}`}>
                <Time value={backup.created_at} />, {backup.by}. {backup.contents}.
              </span>
            </th>
          )}
          <td className={withCourse ? `whitespace-nowrap ${folds}` : 'sm:whitespace-nowrap'}>
            <Time value={backup.created_at} />
            {!withCourse && (
              <span className={`block text-sm text-muted ${underneath}`}>
                {backup.by}. {backup.contents}.
              </span>
            )}
          </td>
          <td className={folds}>{backup.by}</td>
          <td className={folds}>{backup.contents}</td>
          <td className="whitespace-nowrap">
            {backup.status === 'done' && backup.size}
            {backup.status === 'queued' && <Badge>Waiting</Badge>}
            {backup.status === 'running' && <Badge tone="info">Being made</Badge>}
            {backup.status === 'failed' && (
              <>
                <Badge tone="danger">Failed</Badge> <span className="block text-sm whitespace-normal">{backup.error}</span>
              </>
            )}
          </td>
          <td>
            <div className="flex gap-1 max-sm:flex-col max-sm:items-start">
              {backup.status === 'done' && (
                <>
                  <Button size="sm" icon="arrow-down-tray" href={`/backups/${backup.id}/download`} download>
                    Download
                  </Button>
                  {canRestore && (
                    <Button size="sm" icon="arrow-uturn-left" to={`/admin/restore?backup=${backup.id}`}>
                      Restore
                    </Button>
                  )}
                </>
              )}
              {backup.canDelete && (
                <Button
                  size="sm"
                  variant="ghost"
                  icon="trash"
                  aria-label="Delete this backup"
                  confirm="Delete this backup? The file cannot be brought back."
                  busy={remove.isPending && remove.variables.id === backup.id}
                  onClick={() => remove.mutate({ id: backup.id })}
                />
              )}
            </div>
          </td>
        </tr>
      ))}
    </Table>
  )
}
