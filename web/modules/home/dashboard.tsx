import { useMutation, useQuery } from '@tanstack/react-query'
import { Suspense, useEffect, useState } from 'react'
import { textBlock } from '../../../shared/home.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { useEditMode } from '../../app/edit-mode.ts'
import { told } from '../../app/failure.ts'
import { BlockDrawer, CanEdit } from '../../app/frame.tsx'
import { lazily } from '../../app/module.ts'
import { usePerson } from '../../app/start.ts'
import {
  Block,
  Button,
  confirm,
  Form,
  Input,
  Load,
  Loading,
  MarkdownField,
  Menu,
  MenuItem,
  Modal,
  ModalButtons,
  ModalClose,
  PageHeader,
  SortableGroup,
  SortableItem,
  Sortables,
  Submit,
  useForm,
} from '../../ui/index.ts'
import { modules } from '../index.ts'

type Layout = Answer['home']['dashboard']
type Placed = Layout['main'][number]
type Region = 'main' | 'side'

/** The first page after logging in: blocks that each person can add, move and remove. */
export default function Dashboard() {
  const layout = useQuery(trpc.home.dashboard.queryOptions())
  return (
    <>
      <CanEdit />
      <Load query={layout} whole>
        {(data) => <Blocks layout={data} />}
      </Load>
    </>
  )
}

function Blocks({ layout }: { layout: Layout }) {
  const { name } = usePerson()
  const editing = useEditMode()
  const [now, setNow] = useState(layout)
  useEffect(() => setNow(layout), [layout])
  const place = useMutation(trpc.home.placeBlock.mutationOptions(told))
  const reset = useMutation(trpc.home.resetDashboard.mutationOptions(told))

  /** Shown at once, and back again when the server says no. */
  const move = (key: string, region: Region, position: number) => {
    const block = [...now.main, ...now.side].find((one) => one.key === key)
    if (!block) return
    const next = { ...now, main: now.main.filter((one) => one !== block), side: now.side.filter((one) => one !== block) }
    next[region].splice(position, 0, block)
    setNow(next)
    place.mutate({ key, region, position }, { onError: () => setNow(layout) })
  }

  return (
    <Sortables onMove={({ id, to }) => move(String(id), to.group === 'side' ? 'side' : 'main', to.index)}>
      <PageHeader
        title="Dashboard"
        actions={
          editing && (
            <Button
              busy={reset.isPending}
              onClick={async () => {
                if (await confirm('Your blocks go back to the standard set. Text blocks you wrote are deleted.', 'Reset')) reset.mutate()
              }}
            >
              Reset page to default
            </Button>
          )
        }
      />
      <p className="mb-4 text-xl font-bold wrap-anywhere">Hi, {name}!</p>
      {editing && <AddBlock available={now.available} />}
      <InRegion region="main" blocks={now.main} editing={editing} move={move} />
      {(editing || now.side.length > 0) && (
        <BlockDrawer open>
          <InRegion region="side" blocks={now.side} editing={editing} move={move} />
        </BlockDrawer>
      )}
    </Sortables>
  )
}

function AddBlock({ available }: { available: Layout['available'] }) {
  const add = useMutation(trpc.home.addBlock.mutationOptions(told))
  return (
    <Modal
      title="Add a block"
      size="sm"
      trigger={
        <Button icon="plus" className="mb-4 w-full border-dashed!">
          Add a block
        </Button>
      }
    >
      {(close) => (
        <ul className="flex flex-col divide-y divide-line">
          {available.map(({ key, label }) => (
            <li key={key}>
              <button
                type="button"
                disabled={add.isPending}
                onClick={() => add.mutate({ type: key }, { onSuccess: close })}
                className="w-full rounded-sm px-2 py-2.5 text-start text-accent-content hover:bg-accent-soft"
              >
                {label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}

type Moving = { editing: boolean; move: (key: string, region: Region, position: number) => void }

function InRegion({ region, blocks, editing, move }: Moving & { region: Region; blocks: Placed[] }) {
  if (!editing) {
    return (
      <ul className="flex flex-col gap-4">
        {blocks
          // Nothing written yet says nothing, except to who can write it.
          .filter((block) => !block.text || block.text.body.trim())
          .map((block) => (
            <li key={block.key}>
              <OneBlock block={block} />
            </li>
          ))}
      </ul>
    )
  }
  return (
    <>
      <SortableGroup id={region} count={blocks.length} className="flex flex-col gap-4">
        {blocks.map((block, index) => (
          <SortableItem key={block.key} id={block.key} index={index} group={region} label={block.label} className="relative [&_section>header]:pe-24">
            {(handle) => (
              <>
                <div className="absolute end-2 top-2 z-10 flex items-center">
                  {handle}
                  <Actions block={block} region={region} index={index} count={blocks.length} move={move} />
                </div>
                <OneBlock block={block} />
              </>
            )}
          </SortableItem>
        ))}
      </SortableGroup>
      {blocks.length === 0 && <p className="mt-2 rounded-md border border-dashed border-line-strong p-4 text-center text-muted">No blocks here.</p>}
    </>
  )
}

function Actions({ block, region, index, count, move }: Pick<Moving, 'move'> & { block: Placed; region: Region; index: number; count: number }) {
  const { key, label, text } = block
  const [writing, setWriting] = useState(false)
  const remove = useMutation(trpc.home.removeBlock.mutationOptions(told))
  return (
    <>
      <Menu trigger={<Button size="sm" variant="ghost" icon="cog-6-tooth" aria-label={`Actions for the ${label} block`} />}>
        {text && (
          <MenuItem icon="pencil-square" onSelect={() => setWriting(true)}>
            Configure
          </MenuItem>
        )}
        <MenuItem icon="arrow-up" disabled={index === 0} onSelect={() => move(key, region, index - 1)}>
          Move up
        </MenuItem>
        <MenuItem icon="arrow-down" disabled={index === count - 1} onSelect={() => move(key, region, index + 1)}>
          Move down
        </MenuItem>
        <MenuItem icon="arrows-right-left" onSelect={() => move(key, region === 'main' ? 'side' : 'main', 1000)}>
          {region === 'main' ? 'Move to the side' : 'Move to the main column'}
        </MenuItem>
        <MenuItem icon="trash" danger confirm={`Delete the ${label} block from your dashboard?`} onSelect={() => remove.mutate({ key })}>
          Delete
        </MenuItem>
      </Menu>
      {text && (
        <Modal title="Configure the text block" size="lg" open={writing} onOpenChange={setWriting}>
          {(close) => <TextForm blockKey={key} text={text} done={close} />}
        </Modal>
      )}
    </>
  )
}

function TextForm({ blockKey, text, done }: { blockKey: string; text: NonNullable<Placed['text']>; done: () => void }) {
  const form = useForm(textBlock, trpc.home.writeText.mutationOptions(), { values: text, input: (values) => ({ key: blockKey, ...values }), done })
  return (
    <Form form={form}>
      <Input label="Title" maxLength={100} {...form.field('title')} />
      <MarkdownField label="Content" {...form.field('body')} />
      <ModalButtons>
        <ModalClose>
          <Button>Cancel</Button>
        </ModalClose>
        <Submit>Save</Submit>
      </ModalButtons>
    </Form>
  )
}

const screens = Object.assign({}, ...modules.map((module) => module.blocks))

/** Each block is loaded and asks for its data by itself, so a slow one does not hold up the page. */
function OneBlock({ block: { type, label, text } }: { block: Placed }) {
  const load = screens[type]
  if (!load) return null
  const Screen = lazily<{ config: Record<string, unknown> }>(load)
  return (
    <Suspense
      fallback={
        <Block title={label}>
          <Loading />
        </Block>
      }
    >
      <Screen config={text ?? {}} />
    </Suspense>
  )
}
