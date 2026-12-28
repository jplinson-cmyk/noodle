import { useQuery } from '@tanstack/react-query'
import { Alert, type BoundForm, Button, Checkbox, cx, DateTimeField, FieldGroup, FormSection, Input, Select } from '../../../../web/ui/index.ts'
import { type ChecklistSettings, emptyItem, type Item, kinds, mostItems, whoTicks } from '../shared/checklist.ts'
import { trpc } from './api.ts'

export default function ChecklistSettingsForm({ form: around, courseId, activityId }: { form: BoundForm; courseId: number; activityId: number | null }) {
  const form = around as BoundForm<ChecklistSettings>
  const { items } = form.values
  const { linkable = [], ticked = [] } = useQuery(trpc.form.queryOptions({ courseId, activityId })).data ?? {}

  /** Changes the rows, and goes to the button or field that people use next. */
  const put = (rows: Item[], focus: string) => {
    form.set('items', rows)
    setTimeout(() => document.getElementById(focus)?.focus())
  }
  const move = (from: number, to: number, button: 'up' | 'down') => {
    const [row] = items.slice(from, from + 1)
    if (row && to >= 0 && to < items.length) put(items.toSpliced(from, 1).toSpliced(to, 0, row), `item-${button}-${to}`)
  }

  return (
    <>
      <FormSection title="Items" open>
        <div className="space-y-6">
          <p className="text-sm text-muted">Write one thing to do in each row. Leave a row empty to skip it.</p>
          <FieldGroup label="Items" hideLabel error={form.errors.items}>
            <div className="space-y-4">
              {items.map((item, i) => {
                const at = { first: i === 0, last: i === items.length - 1 }
                return (
                  // The boxes only show what is in the row, so the place is all that tells the rows apart.
                  <fieldset key={i} aria-labelledby={`item-${i}`} className="space-y-3 rounded-md border border-line p-4">
                    <div className="flex items-center gap-1">
                      <p id={`item-${i}`} className="flex-1 font-semibold">
                        Item {i + 1}
                      </p>
                      <RowButton id={`item-up-${i}`} icon="arrow-up" off={at.first} label={`Move item ${i + 1} up`} onClick={() => move(i, i - 1, 'up')} />
                      <RowButton id={`item-down-${i}`} icon="arrow-down" off={at.last} label={`Move item ${i + 1} down`} onClick={() => move(i, i + 1, 'down')} />
                      <RowButton icon="trash" label={`Take out item ${i + 1}`} onClick={() => put(items.toSpliced(i, 1), `item-text-${Math.max(0, i - 1)}`)} />
                    </div>
                    <Input id={`item-text-${i}`} label="Text" maxLength={500} {...form.field(`items.${i}.text`)} />
                    <div className="grid gap-3 sm:grid-cols-3">
                      <Select label="Kind" options={kinds} {...form.field(`items.${i}.kind`)} />
                      {item.kind !== 'heading' && (
                        <>
                          <DateTimeField label="To be done by" {...form.field(`items.${i}.due_at`)} />
                          <Select
                            label="Ticks itself after"
                            empty="Nothing, people tick it"
                            options={linkable.map(({ id, title, hasCompletion }) => ({
                              value: id,
                              label: hasCompletion ? title : `${title} (has no completion, so people tick it)`,
                            }))}
                            {...form.field(`items.${i}.linked_activity_id`)}
                          />
                        </>
                      )}
                    </div>
                  </fieldset>
                )
              })}
            </div>
            {items.length < mostItems && (
              <Button
                size="sm"
                icon="plus"
                className="mt-4 self-start"
                onClick={() => put([...items, emptyItem, emptyItem, emptyItem].slice(0, mostItems), `item-text-${items.length}`)}
              >
                Add 3 more items
              </Button>
            )}
          </FieldGroup>
          {linkable.length === 0 && (
            <p className="text-sm text-muted">
              An item can tick itself when a student finishes another activity. For that, choose under "Activity completion" of the other activity when it is finished.
            </p>
          )}
          <TakenOut form={form} ticked={ticked} />
        </div>
      </FormSection>
      <FormSection title="Who ticks" open>
        <Select label="Who ticks the items" options={whoTicks} {...form.field('who_ticks')} />
      </FormSection>
    </>
  )
}

/** It keeps the focus where nothing can move, so somebody with a keyboard does not lose their place. */
const RowButton = ({ off = false, label, ...rest }: { id?: string; icon: string; off?: boolean; label: string; onClick: () => void }) => (
  <Button size="sm" variant="ghost" aria-label={label} aria-disabled={off} className={cx(off && 'opacity-40')} {...rest} />
)

/** Items that people have ticked and that are not among the rows any more. Their ticks only go when somebody says so. */
function TakenOut({ form, ticked }: { form: BoundForm<ChecklistSettings>; ticked: { id: number; text: string; count: number }[] }) {
  const { items, removed } = form.values
  const gone = ticked.filter(({ id }) => !items.some((item) => item.id === id && item.text.trim() !== ''))
  if (gone.length === 0) return null
  return (
    <div className="space-y-3">
      <Alert tone="warning" role="alert">
        {form.errors.removed ?? 'People have ticked items that you took out. Say below that they can go, or leave this page without saving to keep them.'}
      </Alert>
      {gone.map(({ id, text, count }) => (
        <Checkbox
          key={id}
          label={count === 1 ? `Delete "${text}" and the tick of 1 person` : `Delete "${text}" and the ticks of ${count} people`}
          value={removed.includes(id)}
          onChange={(on: boolean) => form.set('removed', on ? [...removed, id] : removed.filter((one) => one !== id))}
        />
      ))}
    </div>
  )
}
