import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import type { ExportForm } from '../../../shared/gradebook.ts'
import { DISPLAYS } from '../../../shared/grades.ts'
import { trpc } from '../../app/api.ts'
import { Button, Checkbox, CheckboxGroup, FormSection, Load, Select } from '../../ui/index.ts'
import { decimalOptions, GroupSelect, StaffPage, type StaffProps } from './parts.tsx'

export default () => <StaffPage heading="Export" page={Export} />

const separators = { comma: 'Comma', semicolon: 'Semicolon', tab: 'Tab' }

/** What goes into the file. The choices stand in the address of the download. */
function Export({ courseId, groups, group }: StaffProps) {
  const items = useQuery(trpc.gradebook.exportItems.queryOptions({ courseId }))
  /** Ids of the items somebody took out. */
  const [left, setLeft] = useState<number[]>([])
  const [form, setForm] = useState<Omit<ExportForm, 'items' | 'group'>>({ display: 'real', decimals: 2, feedback: false, separator: 'comma' })
  const set = (change: Partial<typeof form>) => setForm((now) => ({ ...now, ...change }))
  return (
    <Load query={items}>
      {(items) => {
        const chosen = items.map(({ id }) => id).filter((id) => !left.includes(id))
        const address = new URLSearchParams({
          display: form.display,
          decimals: String(form.decimals),
          feedback: form.feedback ? '1' : '0',
          separator: form.separator,
          ...(group === null ? {} : { group: String(group) }),
        })
        if (chosen.length < items.length) for (const id of chosen) address.append('items', String(id))
        return (
          <div className="max-w-3xl space-y-4">
            <GroupSelect groups={groups} group={group} />
            <FormSection title="Grade items to include" open>
              {items.length === 0 ? (
                <p className="text-muted">Nothing to grade yet.</p>
              ) : (
                <CheckboxGroup
                  label="Grade items"
                  hideLabel
                  options={items.map(({ id, title }) => ({ value: id, label: title }))}
                  value={chosen}
                  onChange={(chosen: number[]) => setLeft(items.map(({ id }) => id).filter((id) => !chosen.includes(id)))}
                />
              )}
            </FormSection>
            <FormSection title="Format" open>
              <Checkbox label="Include feedback" value={form.feedback} onChange={(feedback: boolean) => set({ feedback })} />
              <Select label="Show grades as" options={DISPLAYS} value={form.display} onChange={(display: ExportForm['display']) => set({ display })} />
              <Select label="Decimal places" options={decimalOptions} value={form.decimals} onChange={(decimals: number) => set({ decimals })} />
              <Select label="Separator" options={separators} value={form.separator} onChange={(separator: ExportForm['separator']) => set({ separator })} />
            </FormSection>
            <p className="text-sm text-muted">The file opens in Excel, LibreOffice and Google Sheets. It holds students who are active in the course.</p>
            <Button
              variant="primary"
              icon="arrow-down-tray"
              // An address without items means all of them.
              disabled={items.length > 0 && chosen.length === 0}
              href={`/courses/${courseId}/grades/export?${address}`}
            >
              Download
            </Button>
          </div>
        )
      }}
    </Load>
  )
}
