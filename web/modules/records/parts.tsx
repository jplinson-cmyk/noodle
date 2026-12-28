import { Link } from 'react-router'
import { type RecordField, sortOptions } from '../../../shared/records.ts'
import { queryClient } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { type Bound, Button, Menu, MenuItem, Select, toast } from '../../ui/index.ts'

/** For a button that works at once. What was done, or what went wrong, comes as a short message. */
export const act = <Input,>(done?: string | ((input: Input) => string)) => ({
  ...told,
  onSuccess: (_: unknown, input: Input) => {
    if (done) toast(typeof done === 'string' ? done : done(input), 'success')
    // The button waits until the page shows what it did.
    return queryClient.refetchQueries({ type: 'active' }, { cancelRefetch: false })
  },
})

/** Above the list and the single view: the way to the other one, adding an entry, and more for staff. */
export function Toolbar({ activityId, single = false, page: { staff, canAdd } }: { activityId: number; single?: boolean; page: { staff: boolean; canAdd: boolean } }) {
  const at = `/activities/${activityId}/database/entries`
  const view = (label: string, to: string, current: boolean) => (
    <li>
      <Link to={to} className="pill" aria-current={current ? 'page' : undefined}>
        {label}
      </Link>
    </li>
  )
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <nav aria-label="View">
        <ul className="flex gap-1">
          {view('List view', `/activities/${activityId}`, !single)}
          {view('Single view', at, single)}
        </ul>
      </nav>
      <div className="flex flex-wrap gap-2">
        {staff && (
          <Menu trigger={<Button iconEnd="chevron-down">Actions</Button>}>
            <MenuItem icon="arrow-up-tray" to={`${at}/import`}>
              Import entries
            </MenuItem>
            <MenuItem icon="arrow-down-tray" href={`${at}/export`}>
              Export entries
            </MenuItem>
          </Menu>
        )}
        {canAdd && (
          <Button variant="primary" icon="plus" to={`${at}/create`}>
            Add entry
          </Button>
        )}
      </div>
    </div>
  )
}

/** What the entries are ordered by, and which way. */
export function Sorting({ label, fields, sort, dir }: { label: string; fields: RecordField[]; sort: Bound<string>; dir: Bound<'asc' | 'desc'> }) {
  return (
    <>
      <Select label={label} className="min-w-0 flex-1 basis-36" options={sortOptions(fields)} {...sort} />
      <Select label="Order" className="min-w-0 flex-1 basis-36" options={{ asc: 'Ascending', desc: 'Descending' }} {...dir} />
    </>
  )
}
