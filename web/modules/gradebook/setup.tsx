import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { weightsForm } from '../../../shared/gradebook.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { failure, told } from '../../app/failure.ts'
import {
  ActivityIcon,
  Badge,
  Button,
  Checkbox,
  EmptyState,
  Form,
  Icon,
  Input,
  Load,
  Menu,
  MenuItem,
  Select,
  Submit,
  Table,
  TextLink,
  Time,
  toast,
  useForm,
} from '../../ui/index.ts'
import { DeleteItem, ItemActions, Lock, Release } from './actions.tsx'
import { CategoryDialog } from './category-form.tsx'
import { ItemDialog } from './item-form.tsx'
import { caughtUp, indent, StaffPage, type StaffProps } from './parts.tsx'

type Data = Answer['gradebook']['setup']
type Row = Data['rows'][number]

export default () => (
  <StaffPage
    heading="Gradebook setup"
    manages
    page={Setup}
    actions={({ courseId }) => (
      <>
        <CategoryDialog courseId={courseId} categoryId={null} trigger={<Button>Add category</Button>} />
        <ItemDialog courseId={courseId} itemId={null} trigger={<Button variant="primary">Add grade item</Button>} />
      </>
    )}
  />
)

function Setup({ courseId }: StaffProps) {
  const setup = useQuery(trpc.gradebook.setup.queryOptions({ courseId }))
  return (
    <Load query={setup}>
      {(data) =>
        // The course total is always there.
        data.rows.length === 1 ? (
          <EmptyState icon="chart-bar" title="No grade items yet">
            Assignments and quizzes appear here when you add them to the course.
          </EmptyState>
        ) : (
          <Tree courseId={courseId} data={data} />
        )
      }
    </Load>
  )
}

/** The tree of categories and items, with their weights. */
function Tree({ courseId, data }: { courseId: number; data: Data }) {
  const [selected, setSelected] = useState<string[]>([])
  const [edited, setEdited] = useState<{ kind: 'item' | 'category'; id: number } | null>(null)
  // Only what somebody typed, so a weight that changed elsewhere meanwhile stays as it is.
  const form = useForm(weightsForm, trpc.gradebook.saveWeights.mutationOptions(), {
    values: { weights: {} },
    input: ({ weights }) => ({ courseId, weights }),
    saved: 'Weights saved.',
    done: async (): Promise<void> => {
      await caughtUp(trpc.gradebook.setup.queryFilter())
      form.reset()
    },
  })
  const typed: Record<string, number | null> = form.values.weights
  const dialog = {
    open: true,
    onOpenChange: () => setEdited(null),
    // The weight in the dialog wins over one that was typed in the table.
    onSaved: () => form.set('weights', Object.fromEntries(Object.entries(typed).filter(([key]) => key !== `${edited?.kind}-${edited?.id}`))),
  }

  return (
    <>
      <Form form={form} className="space-y-4">
        <Table
          label="Grade items and categories"
          head={
            <>
              <th scope="col">
                <span className="sr-only">Select</span>
              </th>
              <th scope="col">Name</th>
              <th scope="col">Weight</th>
              <th scope="col">Max grade</th>
              <th scope="col">Actions</th>
            </>
          }
        >
          {data.rows.map((row) => (
            <tr key={row.key}>
              <td>
                {row.kind !== 'total' && (
                  <Checkbox
                    label={`Select ${row.title}`}
                    hideLabel
                    value={selected.includes(row.key)}
                    onChange={(on: boolean) => setSelected((now) => (on ? [...now, row.key] : now.filter((key) => key !== row.key)))}
                  />
                )}
              </td>
              <Name row={row} />
              <td className="tabular-nums">
                {row.kind !== 'total' && row.takesWeight ? (
                  <span className="flex items-center gap-2">
                    <Input
                      label={`Weight of ${row.title}`}
                      hideLabel
                      type="number"
                      step="any"
                      placeholder="auto"
                      size="sm"
                      inputClass="w-20"
                      {...form.field(`weights.${row.key}`)}
                      value={row.key in typed ? typed[row.key] : row.weight}
                    />
                    <span className="text-sm whitespace-nowrap text-muted">{row.computed === null ? 'not counted' : `${row.computed.toFixed(2)}%`}</span>
                  </span>
                ) : (
                  row.kind !== 'total' && row.computed !== null && <span className="text-sm text-muted">{row.computed.toFixed(2)}%</span>
                )}
              </td>
              <td className="tabular-nums">{row.kind !== 'category' && row.maximum}</td>
              <td>
                <Actions courseId={courseId} row={row} onEdit={setEdited} />
              </td>
            </tr>
          ))}
        </Table>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <Move
            courseId={courseId}
            // A row that is gone by now is no choice any more.
            keys={selected.filter((key) => data.rows.some((row) => row.key === key))}
            options={data.options}
            onMoved={() => setSelected([])}
          />
          <Submit>Save changes</Submit>
        </div>
        <p className="text-sm text-muted">Leave a weight empty to work it out. In a natural category typed weights are percentages, and the rest is shared by maximum grade.</p>
      </Form>
      {edited?.kind === 'item' && <ItemDialog courseId={courseId} itemId={edited.id} {...dialog} />}
      {edited?.kind === 'category' && <CategoryDialog courseId={courseId} categoryId={edited.id} {...dialog} />}
    </>
  )
}

function Name({ row }: { row: Row }) {
  return (
    <th scope="row" className="min-w-56">
      <span className={row.kind === 'item' ? 'flex items-center gap-2' : 'flex items-center gap-2 font-bold'} style={indent(row.depth)}>
        {row.kind === 'category' && <Icon name="folder" size={20} className="text-muted" />}
        {row.kind === 'total' && (
          <span className="text-muted" aria-hidden="true">
            x̄
          </span>
        )}
        {row.kind === 'item' &&
          (row.activity ? <ActivityIcon icon={row.activity.icon} category={row.activity.category} size={28} /> : <Icon name="pencil-square" size={20} className="text-muted" />)}
        <span className="min-w-0">
          {row.kind === 'item' && row.activity ? <TextLink to={`/activities/${row.activity.id}`}>{row.title}</TextLink> : row.title}
          {row.kind === 'total' && <span className="block text-xs font-normal text-muted">{row.method}</span>}
          {row.kind === 'item' && row.info && <span className="block max-w-md text-xs whitespace-pre-line text-muted">{row.info}</span>}
        </span>
        {row.kind !== 'total' && (
          <span className="flex flex-wrap gap-1">
            {!row.isReleased && (
              <Badge tone="warning">
                {row.hiddenUntil ? (
                  <span>
                    Hidden until <Time value={row.hiddenUntil} />
                  </span>
                ) : (
                  'Hidden'
                )}
              </Badge>
            )}
            {row.isLocked && <Badge>Locked</Badge>}
            {row.isExtra && <Badge tone="info">Extra credit</Badge>}
          </span>
        )}
      </span>
    </th>
  )
}

function Actions({ courseId, row, onEdit }: { courseId: number; row: Row; onEdit: (row: { kind: 'item' | 'category'; id: number }) => void }) {
  const step = useMutation(trpc.gradebook.step.mutationOptions(told))
  const remove = useMutation(trpc.gradebook.deleteCategory.mutationOptions({ ...told, onSuccess: () => toast('Category deleted. What was inside moved up.', 'success') }))
  const edit = () => onEdit({ kind: row.kind === 'item' ? 'item' : 'category', id: row.id })
  const inside = { courseId, rowKey: row.key, inside: true, question: `Release every mark in ${row.title}? Students with a mark are told.` }
  return (
    <Menu trigger={<Button size="sm" variant="ghost" icon="ellipsis-vertical" aria-label={`Actions for ${row.title}`} />}>
      {row.kind === 'item' ? (
        <ItemActions courseId={courseId} item={{ ...row, activityId: row.activity?.id ?? null }} onEdit={edit} />
      ) : (
        <MenuItem icon="pencil-square" onSelect={edit}>
          {row.id === 0 ? 'Edit course total' : 'Edit category'}
        </MenuItem>
      )}
      {row.kind === 'category' && (
        // Inside can be some of each, so all four are there.
        <>
          <Release {...inside} isReleased />
          <Release {...inside} isReleased={false} />
          <Lock {...inside} isLocked={false} />
          <Lock {...inside} isLocked />
        </>
      )}
      {row.kind !== 'total' && (
        <>
          <MenuItem icon="arrow-up" onSelect={() => step.mutate({ courseId, key: row.key, by: -1 })}>
            Move up
          </MenuItem>
          <MenuItem icon="arrow-down" onSelect={() => step.mutate({ courseId, key: row.key, by: 1 })}>
            Move down
          </MenuItem>
        </>
      )}
      {row.kind === 'item' && !row.activity && <DeleteItem courseId={courseId} item={row} />}
      {row.kind === 'category' && (
        <MenuItem icon="trash" danger confirm={`Delete the category ${row.title}? What is inside moves up.`} onSelect={() => remove.mutate({ courseId, categoryId: row.id })}>
          Delete category
        </MenuItem>
      )}
    </Menu>
  )
}

function Move({ courseId, keys, options, onMoved }: { courseId: number; keys: string[]; options: Data['options']; onMoved: () => void }) {
  const [into, setInto] = useState<number | null>(null)
  const move = useMutation(
    trpc.gradebook.moveTo.mutationOptions({
      onSuccess: () => {
        toast('Moved.', 'success')
        onMoved()
      },
    }),
  )
  const wrong = move.isError ? failure(move.error) : null
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Select
        label="Move selected items to"
        className="min-w-56"
        empty="Directly in the course"
        options={options.map(({ id, name }) => ({ value: id, label: name }))}
        value={into}
        onChange={(id: number | null) => {
          setInto(id)
          move.reset()
        }}
        error={wrong ? (wrong.fields.moveTo ?? wrong.message) : undefined}
      />
      <Button busy={move.isPending} onClick={() => move.mutate({ courseId, keys, moveTo: into })}>
        Move
      </Button>
    </div>
  )
}
