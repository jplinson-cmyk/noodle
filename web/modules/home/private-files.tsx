import { useMutation, useQuery } from '@tanstack/react-query'
import { type ReactNode, useRef, useState } from 'react'
import { type FileView, itemName, maxPrivateFiles, privateQuotaMb } from '../../../shared/home.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { failure, told } from '../../app/failure.ts'
import { upload } from '../../app/upload.ts'
import {
  Button,
  cx,
  ErrorText,
  Form,
  Icon,
  Input,
  LinkButton,
  Load,
  Menu,
  MenuItem,
  Modal,
  ModalButtons,
  ModalClose,
  PageHeader,
  Select,
  Submit,
  Table,
  TextLink,
  Time,
  toast,
  useForm,
  useList,
} from '../../ui/index.ts'

type Data = Answer['home']['privateFiles']
type Folder = Data['folders'][number]
type Item =
  { kind: 'folder'; id: number; name: string; changedAt: string | null } | { kind: 'file'; id: number; name: string; changedAt: string | null; file: Data['files'][number] }
type Asked = { act: 'create' } | { act: 'rename' | 'move' | 'delete'; item: Item }

/** From the top down. */
function pathOf(folders: Folder[], id: number | null): Folder[] {
  const folder = folders.find((one) => one.id === id)
  return folder ? [...pathOf(folders, folder.parentId), folder] : []
}

/** What lies in one folder. Null is the top. */
const inside = ({ folders, files }: Data, folderId: number | null): Item[] => [
  ...folders.filter((folder) => folder.parentId === folderId).map(({ id, name, changedAt }) => ({ kind: 'folder' as const, id, name, changedAt })),
  ...files.filter((file) => file.folderId === folderId).map((file) => ({ kind: 'file' as const, id: file.id, name: file.name, changedAt: file.changedAt, file })),
]

export default function PrivateFiles() {
  return (
    <>
      <PageHeader title="Private files">Only you can see these files.</PageHeader>
      <Load query={useQuery(trpc.home.privateFiles.queryOptions())}>{(data) => <Files data={data} />}</Load>
    </>
  )
}

function Files({ data }: { data: Data }) {
  const [{ folder }, go] = useList({ folder: 0 })
  const [asked, setAsked] = useState<Asked | null>(null)
  const [refused, setRefused] = useState<string[]>([])
  const path = pathOf(data.folders, folder)
  // A folder that is gone is the top.
  const here = path.at(-1)?.id ?? null
  const items = inside(data, data.display === 'tree' ? null : here)
  const show: Show = { data, open: (id) => go({ folder: id ?? 0 }), menu: (item) => <ItemMenu item={item} ask={(act) => setAsked({ act, item })} /> }

  return (
    <>
      <div className="card rounded-md border border-line bg-surface">
        <div className="flex flex-wrap items-center gap-2 rounded-t-md border-b border-line bg-sunk p-2">
          <AddFiles here={here} refused={setRefused} />
          <Button size="sm" icon="folder-plus" onClick={() => setAsked({ act: 'create' })}>
            <span className="max-sm:sr-only">Create folder</span>
          </Button>
          <Button size="sm" icon="arrow-down-tray" href="/user/files/download" download disabled={data.files.length === 0}>
            <span className="max-sm:sr-only">Download all</span>
          </Button>
          <Displays display={data.display} />
        </div>
        <nav aria-label="Folder" className="border-b border-line px-3 py-2 text-sm">
          <ol className="flex flex-wrap items-center gap-1.5">
            {[null, ...path].map((step) => (
              <li key={step?.id ?? 0} className="flex min-w-0 items-center gap-1.5">
                {step && <span aria-hidden="true">/</span>}
                <LinkButton className="truncate" aria-current={(step?.id ?? null) === here ? 'page' : undefined} onClick={() => show.open(step?.id ?? null)}>
                  {step?.name ?? 'Files'}
                </LinkButton>
              </li>
            ))}
          </ol>
        </nav>
        <div className="min-h-48 p-3">
          {items.length === 0 ? (
            <p className="py-12 text-center text-muted">Nothing here yet. Add files or create a folder.</p>
          ) : data.display === 'tree' ? (
            <Tree {...show} items={items} here={here} />
          ) : data.display === 'table' ? (
            <AsTable {...show} items={items} />
          ) : (
            <AsIcons {...show} items={items} />
          )}
        </div>
      </div>
      <div role="alert" className="mt-2 flex flex-col gap-1">
        {refused.map((text) => (
          <ErrorText key={text}>{text}</ErrorText>
        ))}
      </div>
      <p className="mt-2 text-sm text-muted">
        Up to {data.maxMb} MB for each file. You use {data.used} of {privateQuotaMb} MB.
      </p>
      <Windows folders={data.folders} here={here} asked={asked} close={() => setAsked(null)} />
    </>
  )
}

/** Files are kept as soon as they arrive. One that is refused does not stop the others. */
function AddFiles({ here, refused }: { here: number | null; refused: (texts: string[]) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [going, setGoing] = useState<string | null>(null)
  const add = useMutation(trpc.home.addFiles.mutationOptions())

  const send = async (picked: File[]) => {
    if (picked.length === 0) return
    if (picked.length > maxPrivateFiles) return refused([`Choose at most ${maxPrivateFiles} files.`])
    refused([])
    const wrong: string[] = []
    const uploads: string[] = []
    try {
      for (const file of picked) {
        try {
          uploads.push((await upload(file, (percent) => setGoing(`Uploading ${file.name}: ${percent}%`))).upload)
        } catch (error) {
          wrong.push((error as Error).message)
        }
      }
      if (uploads.length > 0) {
        const kept = await add.mutateAsync({ folderId: here, uploads })
        wrong.push(...kept.refused)
        if (kept.added > 0) toast(kept.added === 1 ? 'File added.' : `${kept.added} files added.`, 'success')
      }
    } catch (error) {
      wrong.push(failure(error).message)
    }
    setGoing(null)
    refused([...new Set(wrong)])
  }

  return (
    <>
      <Button size="sm" icon="document-plus" busy={going !== null} onClick={() => input.current?.click()}>
        <span className="max-sm:sr-only">Add files</span>
      </Button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          const picked = [...(event.target.files ?? [])]
          // Without this the same file could not be chosen again.
          event.target.value = ''
          void send(picked)
        }}
      />
      <span role="status" className={cx('min-w-0 text-sm wrap-anywhere', !going && '-ms-2')}>
        {going}
      </span>
    </>
  )
}

const displays = {
  icons: { icon: 'rectangle-group', label: 'Display with icons' },
  table: { icon: 'list-bullet', label: 'Display as a table' },
  tree: { icon: 'bars-3-bottom-right', label: 'Display as a tree' },
} as const

function Displays({ display }: { display: FileView }) {
  const choose = useMutation(trpc.home.chooseDisplay.mutationOptions(told))
  return (
    <fieldset aria-label="Display" className="ms-auto flex gap-1">
      {(Object.keys(displays) as FileView[]).map((view) => (
        <Button
          key={view}
          size="sm"
          variant="ghost"
          icon={displays[view].icon}
          aria-label={displays[view].label}
          aria-pressed={display === view}
          className="aria-pressed:bg-accent-soft!"
          onClick={() => choose.mutate({ display: view })}
        />
      ))}
    </fieldset>
  )
}

const ItemMenu = ({ item, ask }: { item: Item; ask: (act: 'rename' | 'move' | 'delete') => void }) => (
  <Menu trigger={<Button size="xs" variant="ghost" icon="ellipsis-vertical" aria-label={`Actions for ${item.name}`} />}>
    {item.kind === 'file' && (
      <MenuItem icon="arrow-down-tray" href={`${item.file.url}/download`}>
        Download
      </MenuItem>
    )}
    <MenuItem icon="pencil-square" onSelect={() => ask('rename')}>
      Rename
    </MenuItem>
    <MenuItem icon="folder-arrow-down" onSelect={() => ask('move')}>
      Move
    </MenuItem>
    <MenuItem icon="trash" danger onSelect={() => ask('delete')}>
      Delete
    </MenuItem>
  </Menu>
)

type Show = { data: Data; open: (folderId: number | null) => void; menu: (item: Item) => ReactNode }
type Items = { items: Item[] }

const iconOf = (item: Item) => (item.kind === 'folder' ? 'folder' : item.file.icon)

/** A folder opens here, a file in a tab of its own. */
const ItemName = ({ item, open, className }: Pick<Show, 'open'> & { item: Item; className?: string }) =>
  item.kind === 'folder' ? (
    <LinkButton className={cx('wrap-anywhere', className)} onClick={() => open(item.id)}>
      <span className="sr-only">Folder </span>
      {item.name}
    </LinkButton>
  ) : (
    <TextLink href={item.file.url} newTab className={cx('wrap-anywhere', className)}>
      {item.name}
    </TextLink>
  )

const AsIcons = ({ items, open, menu }: Show & Items) => (
  <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
    {items.map((item) => (
      <li key={`${item.kind} ${item.id}`} className="relative flex flex-col items-center gap-2 rounded-md border border-line p-3 text-center text-sm hover:bg-sunk">
        <Icon name={iconOf(item)} className="size-12 text-muted" />
        <ItemName item={item} open={open} className="line-clamp-2 text-center" />
        <div className="absolute end-1 top-1">{menu(item)}</div>
      </li>
    ))}
  </ul>
)

const AsTable = ({ items, open, menu }: Show & Items) => (
  <Table
    label="Files"
    head={
      <>
        <th scope="col">Name</th>
        <th scope="col">Last changed</th>
        <th scope="col">Size</th>
        <th scope="col">Type</th>
        <th scope="col">
          <span className="sr-only">Actions</span>
        </th>
      </>
    }
  >
    {items.map((item) => (
      <tr key={`${item.kind} ${item.id}`}>
        <th scope="row" className="text-start font-normal">
          <span className="flex min-w-48 items-center gap-2">
            <Icon name={iconOf(item)} size={20} className="text-muted" />
            <ItemName item={item} open={open} />
          </span>
        </th>
        <td>
          <Time value={item.changedAt} />
        </td>
        <td className="whitespace-nowrap tabular-nums">{item.kind === 'folder' ? '-' : item.file.size}</td>
        <td>{item.kind === 'folder' ? 'Folder' : item.file.type}</td>
        <td>{menu(item)}</td>
      </tr>
    ))}
  </Table>
)

/** Everything, with the folders inside each other. Which ones are open is the business of the browser. */
function Tree({ items, data, open, menu, here, className }: Show & Items & { here: number | null; className?: string }) {
  return (
    <ul className={cx('flex flex-col', className)}>
      {items.map((item) =>
        item.kind === 'folder' ? (
          <li key={`folder ${item.id}`} className="relative">
            <details open>
              <summary className="flex min-h-10 cursor-pointer items-center gap-2 rounded-sm pe-12 hover:bg-sunk">
                <Icon name="folder" size={20} className="text-muted" />
                <span className={cx('min-w-0 wrap-anywhere', here === item.id && 'font-bold')}>{item.name}</span>
                {here === item.id && <span className="text-sm text-muted">(new files go here)</span>}
              </summary>
              {here !== item.id && (
                <LinkButton className="ms-7 text-sm" onClick={() => open(item.id)}>
                  Add files here<span className="sr-only">: {item.name}</span>
                </LinkButton>
              )}
              <Tree items={inside(data, item.id)} data={data} open={open} menu={menu} here={here} className="ms-3 border-s border-line ps-3" />
            </details>
            <div className="absolute end-0 top-2">{menu(item)}</div>
          </li>
        ) : (
          <li key={`file ${item.id}`} className="flex min-h-10 items-center gap-2">
            <Icon name={iconOf(item)} size={20} className="text-muted" />
            <span className="min-w-0 flex-1">
              <ItemName item={item} open={open} />
            </span>
            {menu(item)}
          </li>
        ),
      )}
    </ul>
  )
}

function Windows({ folders, here, asked, close }: { folders: Folder[]; here: number | null; asked: Asked | null; close: () => void }) {
  const act = asked?.act
  const item = asked && asked.act !== 'create' ? asked.item : null
  const say = (open: boolean) => open || close()
  return (
    <>
      <Modal title="Create folder" size="sm" open={act === 'create'} onOpenChange={say}>
        <CreateFolder here={here} close={close} />
      </Modal>
      <Modal title="Rename" size="sm" open={act === 'rename'} onOpenChange={say}>
        {item && <Rename item={item} close={close} />}
      </Modal>
      <Modal title={`Move ${item?.name ?? ''}`} size="sm" open={act === 'move'} onOpenChange={say}>
        {item && <Move item={item} folders={folders} here={here} close={close} />}
      </Modal>
      <Modal title="Delete" size="sm" open={act === 'delete'} onOpenChange={say}>
        {item && <Delete item={item} close={close} />}
      </Modal>
    </>
  )
}

const Buttons = ({ children }: { children: ReactNode }) => (
  <ModalButtons>
    <ModalClose>
      <Button>Cancel</Button>
    </ModalClose>
    {children}
  </ModalButtons>
)

function CreateFolder({ here, close }: { here: number | null; close: () => void }) {
  const form = useForm(itemName, trpc.home.createFolder.mutationOptions(), { values: { name: '' }, input: (values) => ({ ...values, parentId: here }), done: close })
  return (
    <Form form={form}>
      <Input label="Name" maxLength={100} required {...form.field('name')} />
      <Buttons>
        <Submit>Create</Submit>
      </Buttons>
    </Form>
  )
}

function Rename({ item: { kind, id, name }, close }: { item: Item; close: () => void }) {
  const form = useForm(itemName, trpc.home.renameItem.mutationOptions(), { values: { name }, input: (values) => ({ kind, id, ...values }), done: close })
  return (
    <Form form={form}>
      <Input label="Name" maxLength={100} required {...form.field('name')} />
      <Buttons>
        <Submit>Rename</Submit>
      </Buttons>
    </Form>
  )
}

function Move({ item: { kind, id }, folders, here, close }: { item: Item; folders: Folder[]; here: number | null; close: () => void }) {
  const [into, setInto] = useState(here)
  const move = useMutation(trpc.home.moveItem.mutationOptions({ onSuccess: close }))
  const named = (folder: Folder) => pathOf(folders, folder.id).map((one) => one.name)
  const targets = folders.map((folder) => ({ value: folder.id, label: named(folder).join(' / ') })).sort((a, b) => a.label.localeCompare(b.label))
  return (
    <>
      <Select label="To folder" empty="Files" options={targets} value={into} onChange={setInto} error={move.isError ? failure(move.error).message : undefined} />
      <Buttons>
        <Button variant="primary" busy={move.isPending} onClick={() => move.mutate({ kind, id, into })}>
          Move
        </Button>
      </Buttons>
    </>
  )
}

function Delete({ item: { kind, id, name }, close }: { item: Item; close: () => void }) {
  const remove = useMutation(trpc.home.deleteItem.mutationOptions({ ...told, onSuccess: close }))
  return (
    <>
      <p className="wrap-anywhere">
        Delete &quot;{name}&quot;{kind === 'folder' && ' and everything in it'}? This cannot be undone.
      </p>
      <Buttons>
        <Button variant="danger" busy={remove.isPending} onClick={() => remove.mutate({ kind, id })}>
          Delete
        </Button>
      </Buttons>
    </>
  )
}
