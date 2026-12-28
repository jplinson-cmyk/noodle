import { cx } from './cx.ts'
import { Select } from './inputs.tsx'

/** Which group a list of people shows. menu is what groups.menu() of the server answers. onChange gets 0 for everybody. */
export function GroupMenu({
  menu,
  value,
  onChange,
  className,
}: {
  menu: { mode: 'separate' | 'visible'; everyone: boolean; groups: { id: number; name: string }[] } | null
  value: number | null
  onChange: (group: number) => void
  className?: string
}) {
  if (!menu) return null
  if (menu.groups.length === 0) return menu.everyone ? null : <p className={cx('text-muted', className)}>You are not in a group.</p>
  return (
    <Select
      className={cx('max-w-xs', className)}
      label={menu.mode === 'separate' ? 'Separate groups' : 'Visible groups'}
      empty={menu.everyone ? 'All participants' : 'All my groups'}
      options={menu.groups.map(({ id, name }) => ({ value: id, label: name }))}
      value={value}
      onChange={(group: number | null) => onChange(group ?? 0)}
    />
  )
}
