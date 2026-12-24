import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { choosableTypes, type QuestionType, questionTypes } from '../../../shared/questions.ts'
import { type BankFilter, bankFilter, counted, moveInput, statusLabels, tagsInput } from '../../../shared/questions-pages.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import {
  Badge,
  Button,
  Checkbox,
  EmptyState,
  Form,
  Icon,
  Input,
  Load,
  Markdown,
  Menu,
  MenuItem,
  Modal,
  ModalButtons,
  ModalClose,
  Pagination,
  Select,
  SortHeader,
  Submit,
  Table,
  TextLink,
  Time,
  useForm,
  useList,
} from '../../ui/index.ts'
import { BankPage, categoryOptions, formSays, TagOffers, told, useSavedAtOnce } from './parts.tsx'
import { TypeChooser } from './type-chooser.tsx'

type Bank = Answer['questions']['bank']
type Row = Bank['list']['rows'][number]

const noFilters = { search: '', type: '', tag: '', state: '', creator: '' }
type Filters = typeof noFilters
type Name = keyof Filters
const names: Record<Name, string> = { search: 'Search', type: 'Type', tag: 'Tag', state: 'Status', creator: 'Created by' }
const allNames = Object.keys(names) as Name[]
const start = { category: 0, sub: 1, ...noFilters, sort: 'created_at', dir: 'desc', page: 1 }

/** The questions of a course, whichever quiz uses them. */
export default function QuestionBank() {
  const courseId = useNumber('course')
  const [list, setList] = useList(start)
  const { search, type, tag, state, creator } = list
  const filters: Filters = { search, type, tag, state, creator }
  // Words that mean nothing fall back to the usual, on the server too.
  const filter = bankFilter.parse({ ...filters, creator: Number(creator) || null, sub: list.sub !== 0, sort: list.sort, desc: list.dir !== 'asc', page: list.page }) as BankFilter
  const bank = useQuery(trpc.questions.bank.queryOptions({ courseId, categoryId: list.category || null, filter }, { placeholderData: keepPreviousData }))
  const [adding, setAdding] = useState(false)
  const filtered = allNames.some((name) => filters[name] !== '')

  return (
    <BankPage query={bank} title="Question bank">
      {(data) => (
        <>
          <div className="mb-4 max-w-xl space-y-2">
            <Select label="Select a category" options={categoryOptions(data.categories)} value={data.category.id} onChange={(category: number) => setList({ category })} />
            <Checkbox label="Also show questions from subcategories" value={list.sub !== 0} onChange={(yes: boolean) => setList({ sub: yes ? 1 : 0 })} />
            {data.category.info && <Markdown text={data.category.info} className="mt-3 text-sm" />}
          </div>
          <FilterForm data={data} filters={filters} onChange={setList} />
          <Button variant="primary" icon="plus" className="mb-4" onClick={() => setAdding(true)}>
            Create a new question
          </Button>
          <TypeChooser create={adding ? `/courses/${courseId}/questions/create?category=${data.category.id}` : null} onClose={() => setAdding(false)} />
          {data.list.total === 0 ? (
            <EmptyState icon="question-mark-circle" title={filtered ? 'No questions match' : 'No questions yet'}>
              {filtered ? 'Clear the filters or look in another category.' : 'Create the first question of this category, or import some from a file.'}
            </EmptyState>
          ) : (
            <Questions courseId={courseId} data={data} list={list} setList={setList} />
          )}
        </>
      )}
    </BankPage>
  )
}

/** One row for each condition. They count after "Apply filters". */
function FilterForm({ data, filters, onChange }: { data: Bank; filters: Filters; onChange: (filters: Partial<Filters>) => void }) {
  const inUse = allNames.filter((name) => filters[name] !== '')
  const [open, setOpen] = useState<Name[]>(allNames.filter((name) => name === 'search' || inUse.includes(name)))
  const [draft, setDraft] = useState(filters)
  const add = useRef<HTMLButtonElement>(null)
  const own = useId()
  const now = JSON.stringify(filters)
  // "Clear filters", or the Back button.
  useEffect(() => {
    const filters: Filters = JSON.parse(now)
    setDraft(filters)
    setOpen((open) => allNames.filter((name) => filters[name] !== '' || (open.includes(name) && name === 'search')))
  }, [now])

  const choices: Record<Exclude<Name, 'search'>, Record<string, string>> = {
    type: Object.fromEntries(choosableTypes.map((type) => [type, questionTypes[type].label])),
    tag: Object.fromEntries(data.tags.map((tag) => [tag, tag])),
    state: statusLabels,
    creator: Object.fromEntries(data.creators.map(({ id, name }) => [id, name])),
  }
  const drop = (name: Name) => {
    setOpen(open.filter((one) => one !== name))
    setDraft({ ...draft, [name]: '' })
    onChange({ [name]: '' })
    // The row that held the focus is gone.
    setTimeout(() => add.current?.focus())
  }
  const field = (name: Name) => ({ id: `${own}${name}`, label: names[name], value: draft[name], onChange: (value: string | null) => setDraft({ ...draft, [name]: value ?? '' }) })

  return (
    <search className="mb-4 block rounded-md border border-line bg-sunk p-3" aria-label="Filter questions">
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault()
          onChange(Object.fromEntries(allNames.map((name) => [name, open.includes(name) ? draft[name].trim() : ''])))
        }}
      >
        {open.map((name) => (
          <div key={name} className="flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1 sm:max-w-sm">
              {name === 'search' ? (
                <Input type="search" icon="magnifying-glass" maxLength={100} {...field(name)} />
              ) : (
                <Select empty="Any" options={choices[name]} {...field(name)} />
              )}
            </div>
            <Button variant="ghost" icon="x-mark" aria-label={`Remove condition ${names[name]}`} onClick={() => drop(name)} />
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          {open.length < allNames.length && (
            <Menu
              align="start"
              trigger={
                <Button ref={add} icon="plus">
                  Add condition
                </Button>
              }
            >
              {allNames
                .filter((name) => !open.includes(name))
                .map((name) => (
                  <MenuItem
                    key={name}
                    onSelect={() => {
                      setOpen([...open, name])
                      // After the menu, which gives the focus back to its button.
                      setTimeout(() => document.getElementById(`${own}${name}`)?.focus(), 50)
                    }}
                  >
                    {names[name]}
                  </MenuItem>
                ))}
            </Menu>
          )}
          <Button type="submit" variant="primary">
            Apply filters
          </Button>
          {inUse.length > 0 && <Button onClick={() => onChange(noFilters)}>Clear filters</Button>}
        </div>
      </form>
      {inUse.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2 text-sm" aria-label="Filters in use">
          {inUse.map((name) => (
            <li key={name} className="flex items-center gap-1 rounded-full border border-line-strong bg-surface py-1 ps-3 pe-1">
              <span className="wrap-anywhere">
                {names[name]}: {name === 'search' ? filters.search : (choices[name][filters[name]] ?? filters[name])}
              </span>
              <button
                type="button"
                aria-label={`Remove filter ${names[name]}`}
                onClick={() => drop(name)}
                className="flex size-6 items-center justify-center rounded-full hover:bg-sunk-strong"
              >
                <Icon name="x-mark" size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </search>
  )
}

/** A phone hides these columns and shows their facts under the name instead. */
const wide = 'max-lg:hidden'
type List = { sort: string; dir: string }

function Questions({ courseId, data, list, setList }: { courseId: number; data: Bank; list: List; setList: (change: Partial<List>) => void }) {
  const { rows, total, page } = data.list
  const [ticked, setTicked] = useState<number[]>([])
  // Only what can be seen, so nobody deletes what they forgot.
  const selected = rows.filter((row) => ticked.includes(row.id)).map((row) => row.id)
  const [open, setOpen] = useState<{ what: 'tags' | 'history'; row: Row } | null>(null)
  const close = () => setOpen(null)
  const { mutate: duplicate } = useMutation(trpc.questions.duplicate.mutationOptions(told('Question duplicated.')))
  const { mutate: remove } = useMutation(trpc.questions.delete.mutationOptions(told('Question deleted. Quizzes that use it keep it.')))
  const sorted = { list, onChange: setList }

  return (
    <>
      <Table
        label="Questions"
        head={
          <>
            <th scope="col">
              <Tick label="Select all on this page" value={selected.length === rows.length} onChange={(yes) => setTicked(yes ? rows.map((row) => row.id) : [])} />
            </th>
            <SortHeader column="name" {...sorted}>
              Question
            </SortHeader>
            <SortHeader column="type" className={wide} {...sorted}>
              Type
            </SortHeader>
            <th scope="col">
              <span className="sr-only">Actions</span>
            </th>
            <SortHeader column="status" className={wide} {...sorted}>
              Status
            </SortHeader>
            <th scope="col" className={wide}>
              Version
            </th>
            <th scope="col" className={wide}>
              Usage
            </th>
            <th scope="col" className={wide}>
              Last used
            </th>
            <SortHeader column="created_at" className={wide} {...sorted}>
              Created by
            </SortHeader>
            <SortHeader column="updated_at" className={wide} {...sorted}>
              Last changed
            </SortHeader>
          </>
        }
      >
        {rows.map((row) => {
          const type = questionTypes[row.type as QuestionType]
          const at = { courseId, questionId: row.id }
          const here = `/courses/${courseId}/questions/${row.id}`
          const status = <Status courseId={courseId} row={row} />
          const used = row.quizzes === 0 ? 'Not used' : counted(row.quizzes, ':count quiz', ':count quizzes')
          const lastUsed = row.last_used_at ? <Time value={row.last_used_at} /> : 'Never'
          const facts: [string, ReactNode][] = [
            ['Type', type.label],
            ['Status', status],
            ['Version', `v:${row.version}`],
            ['Usage', used],
            ['Last used', lastUsed],
            ['Created by', <Who key="created" name={row.creator} at={row.created_at} />],
            ['Last changed', <Who key="changed" name={row.editor} at={row.updated_at} />],
          ]
          return (
            <tr key={row.id}>
              <td>
                <Tick
                  label={`Select ${row.name}`}
                  value={selected.includes(row.id)}
                  onChange={(yes) => setTicked(yes ? [...selected, row.id] : selected.filter((id) => id !== row.id))}
                />
              </td>
              <th scope="row" className="lg:min-w-56">
                <TextLink to={`${here}/edit`} className="font-medium wrap-anywhere">
                  {row.name}
                </TextLink>{' '}
                {row.id_number && <Badge>{row.id_number}</Badge>}
                <span className="block text-sm wrap-anywhere text-muted">{row.text}</span>
                {row.tags.length > 0 && (
                  <span className="mt-1 flex flex-wrap gap-1">
                    <span className="sr-only">Tags:</span>
                    {row.tags.map((tag) => (
                      <Badge key={tag} tone="info">
                        {tag}
                      </Badge>
                    ))}
                  </span>
                )}
                <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 text-sm lg:hidden">
                  {facts.map(([name, fact]) => (
                    <div key={name} className="contents">
                      <dt className="text-muted">{name}</dt>
                      <dd>{fact}</dd>
                    </div>
                  ))}
                </dl>
              </th>
              <td className={wide} title={type.label}>
                <Icon name={type.icon} size={20} className="text-muted" />
                <span className="sr-only">{type.label}</span>
              </td>
              <td className="max-lg:align-top">
                <Menu align="start" trigger={<Button size="sm" variant="ghost" icon="ellipsis-vertical" aria-label={`Actions for ${row.name}`} />}>
                  <MenuItem icon="pencil-square" to={`${here}/edit`}>
                    Edit question
                  </MenuItem>
                  <MenuItem icon="document-duplicate" onSelect={() => duplicate(at)}>
                    Duplicate
                  </MenuItem>
                  <MenuItem icon="tag" onSelect={() => setOpen({ what: 'tags', row })}>
                    Manage tags
                  </MenuItem>
                  <MenuItem icon="magnifying-glass" to={`${here}/preview`} newTab>
                    Preview in a new tab
                  </MenuItem>
                  <MenuItem icon="clock" onSelect={() => setOpen({ what: 'history', row })}>
                    History
                  </MenuItem>
                  <MenuItem icon="trash" danger confirm="Delete this question from the bank? Quizzes that use it keep it." onSelect={() => remove({ courseId, ids: [row.id] })}>
                    Delete
                  </MenuItem>
                </Menu>
              </td>
              <td className={wide}>{status}</td>
              <td className={wide}>v:{row.version}</td>
              <td className={wide}>{used}</td>
              <td className={`text-sm ${wide}`}>{lastUsed}</td>
              <td className={wide}>
                <Who name={row.creator} at={row.created_at} stacked />
              </td>
              <td className={wide}>
                <Who name={row.editor} at={row.updated_at} stacked />
              </td>
            </tr>
          )
        })}
      </Table>
      <Pagination page={page} perPage={25} total={total} />
      {selected.length > 0 && <WithSelected courseId={courseId} ids={selected} categories={data.categories} />}

      <Modal title="Manage tags" open={open?.what === 'tags'} onOpenChange={close}>
        {open && <TagsForm courseId={courseId} row={open.row} all={data.tags} close={close} />}
      </Modal>
      <Modal title={`History of ${open?.row.name}`} size="lg" open={open?.what === 'history'} onOpenChange={close}>
        {open && <History courseId={courseId} questionId={open.row.id} />}
      </Modal>
    </>
  )
}

const Tick = ({ label, value, onChange }: { label: string; value: boolean; onChange: (yes: boolean) => void }) => (
  <Checkbox label={label} hideLabel value={value} onChange={onChange} />
)

function Status({ courseId, row }: { courseId: number; row: Row }) {
  const { mutate } = useMutation(
    trpc.questions.setStatus.mutationOptions(told((_, { status }) => (status === 'draft' ? 'Question is a draft. Quizzes that have it keep it.' : 'Question is ready.'))),
  )
  const status = useSavedAtOnce(row.status as keyof typeof statusLabels, (status, options) => mutate({ courseId, questionId: row.id, status }, options))
  return <Select label={`Status of ${row.name}`} hideLabel size="sm" className="w-24" options={statusLabels} {...status} />
}

const Who = ({ name, at, stacked }: { name: string | null; at: string | Date | null; stacked?: boolean }) => (
  <>
    {name ?? 'Unknown'}
    {stacked ? <Time value={at} className="block text-sm text-muted" /> : <>, {<Time value={at} />}</>}
  </>
)

/** Moves or deletes what is ticked. */
function WithSelected({ courseId, ids, categories }: { courseId: number; ids: number[]; categories: Bank['categories'] }) {
  const form = useForm(moveInput, trpc.questions.move.mutationOptions(formSays), {
    values: { target: null as unknown as number },
    input: ({ target }) => ({ courseId, ids, target }),
  })
  const { mutate: remove } = useMutation(
    trpc.questions.delete.mutationOptions(
      told(({ count }) => counted(count, ':count question deleted. Quizzes that use it keep it.', ':count questions deleted. Quizzes that use them keep them.')),
    ),
  )
  return (
    <Form form={form} className="mt-4 flex flex-wrap items-end gap-3 rounded-md border border-line bg-sunk p-3">
      <p className="w-full font-medium">With selected:</p>
      <Select label="Move to" className="w-full sm:w-72" empty="Choose a category" options={categoryOptions(categories)} {...form.field('target')} />
      <Submit variant="default">Move</Submit>
      <Button variant="danger" confirm="Delete the selected questions from the bank? Quizzes that use them keep them." onClick={() => remove({ courseId, ids })}>
        Delete
      </Button>
    </Form>
  )
}

function TagsForm({ courseId, row, all, close }: { courseId: number; row: Row; all: string[]; close: () => void }) {
  const form = useForm(tagsInput, trpc.questions.saveTags.mutationOptions(), {
    values: { tags: row.tags.join(', ') },
    input: ({ tags }) => ({ courseId, questionId: row.id, tags }),
    saved: 'Tags saved.',
    done: close,
  })
  return (
    <Form form={form} className="space-y-4">
      <Input label="Tags" maxLength={1000} description="Separate tags with commas." {...form.field('tags')} />
      <TagOffers all={all} value={form.values.tags} onChange={(tags) => form.set('tags', tags)} />
      <ModalButtons>
        <ModalClose>
          <Button>Cancel</Button>
        </ModalClose>
        <Submit>Save changes</Submit>
      </ModalButtons>
    </Form>
  )
}

function History({ courseId, questionId }: { courseId: number; questionId: number }) {
  const history = useQuery(trpc.questions.history.queryOptions({ courseId, questionId }))
  return (
    <Load query={history}>
      {(versions) => (
        <ul className="divide-y divide-line">
          {versions.map(({ number, name, text, creator, created_at }, index) => (
            <li key={number} className="py-3">
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">Version {number}</span>
                {index === 0 && <Badge tone="info">Latest</Badge>}
                <span className="text-sm text-muted">
                  <Who name={creator} at={created_at} />
                </span>
                <TextLink to={`/courses/${courseId}/questions/${questionId}/preview?version=${number}`} target="_blank" className="text-sm">
                  Preview version {number} in a new tab
                </TextLink>
              </p>
              <p className="text-sm wrap-anywhere">
                {name}. <span className="text-muted">{text}</span>
              </p>
            </li>
          ))}
        </ul>
      )}
    </Load>
  )
}
