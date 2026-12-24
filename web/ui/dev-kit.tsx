import { useState } from 'react'
import { z } from 'zod'
import { BlockDrawer, CanEdit } from '../app/frame.tsx'
import {
  ActivityIcon,
  Alert,
  Avatar,
  Badge,
  Block,
  Button,
  Card,
  Checkbox,
  CheckboxGroup,
  DateTimeField,
  EmptyState,
  FileField,
  FileList,
  Form,
  FormSection,
  Heading,
  Help,
  Icon,
  InitialsBar,
  Input,
  LinkButton,
  Load,
  Loading,
  Markdown,
  MarkdownField,
  Menu,
  MenuChoice,
  MenuItem,
  MenuLabel,
  MenuMore,
  MenuSeparator,
  MenuSwitch,
  Modal,
  ModalButtons,
  ModalClose,
  PageHeader,
  Pagination,
  Popup,
  Progress,
  RadioGroup,
  SearchField,
  Segments,
  Select,
  SortableGroup,
  SortableItem,
  SortableList,
  Sortables,
  SortHeader,
  StickyFooter,
  Submit,
  Switch,
  Table,
  Tabs,
  Textarea,
  TextLink,
  Time,
  Tooltip,
  toast,
  useForm,
  useList,
} from './index.ts'

// Every part of the kit in every state, at /dev/kit. Not in the program that is built.

const tones = ['neutral', 'info', 'success', 'warning', 'danger'] as const
const people = Array.from({ length: 47 }, (_, i) => ({
  id: i + 1,
  name: `${['Ana', 'Ben', 'Carla', 'Dev', 'Ella'][i % 5]} ${['Reyes', 'Okafor', 'Lind', 'Marsh'][i % 4]} ${i + 1}`,
  role: i % 6 ? 'Student' : 'Teacher',
  seen: `2026-0${(i % 9) + 1}-14T09:3${i % 10}:00.000Z`,
}))
const words =
  '# Heading 1\n\n## Heading 2\n\nSome **bold** and _italic_ text, a [link](https://example.com) and `code`. <b>HTML</b> goes.\n\n- one\n- two\n  - deeper\n\n1. first\n2. second\n\n- [x] done\n- [ ] open\n\n> A quote.\n\n| Week | Subject |\n|---|---|\n| 1 | Start |\n| 2 | A longer subject |\n\n```\nlet a = 1\n```\n\n[not a link](javascript:alert(1)) <script>alert(1)</script>'

const schema = z.object({
  title: z.string().min(1, 'Fill in this field.').max(20, 'Use at most 20 characters.'),
  email: z.email('This is not an email address.'),
  secret: z.string(),
  size: z.number({ error: 'Enter a number.' }).max(10, 'Enter 10 or less.'),
  about: z.string(),
  text: z.string().min(1, 'Fill in this field.'),
  role: z.string().nullable(),
  opens: z.string().nullable(),
  day: z.string().nullable(),
  visible: z.boolean(),
  terms: z.boolean().refine(Boolean, 'Tick this box to go on.'),
  kind: z.string(),
  days: z.array(z.number()).min(1, 'Choose at least one.'),
  uploads: z.array(z.string()),
  hidden: z.string().min(1, 'Something is wrong with a field that is not on this page.'),
})

function Forms() {
  const form = useForm(
    schema,
    { mutationFn: async (values: z.input<typeof schema>) => new Promise((done) => setTimeout(() => done(values), 800)) },
    {
      values: {
        title: 'Biology',
        email: '',
        secret: 'words',
        size: 4,
        about: '',
        text: words,
        role: null,
        opens: '2026-12-24T18:30',
        day: null,
        visible: true,
        terms: false,
        kind: 'a',
        days: [1],
        uploads: [],
        hidden: '',
      },
      saved: 'Saved.',
    },
  )
  return (
    <Form form={form}>
      <div>
        <FormSection title="General" open>
          <Input label="Title" required help="Shown in lists." {...form.field('title')} />
          <Input label="Email address" type="email" icon="envelope" description="We send nothing here." {...form.field('email')} />
          <Input label="Password" type="password" {...form.field('secret')} />
          <Input label="Number of groups" type="number" inputClass="max-w-32" {...form.field('size')} />
          <Textarea label="About" rows={3} placeholder="A few words" {...form.field('about')} />
          <Select label="Role" empty="Choose a role" options={{ student: 'Student', teacher: 'Teacher' }} {...form.field('role')} />
          <MarkdownField label="Description" description="Shown on the course page." rows={5} onPicture={async () => '/favicon.svg'} {...form.field('text')} />
        </FormSection>
        <FormSection title="Dates and choices">
          <DateTimeField label="Opens" {...form.field('opens')} />
          <DateTimeField label="Day" date {...form.field('day')} />
          <RadioGroup
            label="Kind"
            options={[
              { value: 'a', label: 'Open', description: 'Everyone can join.' },
              { value: 'b', label: 'Closed' },
              { value: 'c', label: 'Not here', disabled: true },
            ]}
            {...form.field('kind')}
          />
          <CheckboxGroup label="Days" inline options={['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((label, value) => ({ value, label }))} {...form.field('days')} />
          <Switch label="Visible" description="Students see it at once." {...form.field('visible')} />
          <Checkbox label="I agree" {...form.field('terms')} />
        </FormSection>
        <FormSection title="Files">
          <FileField label="Files" multiple max={3} {...form.field('uploads')} />
          <Input label="Switched off" disabled value="Cannot be changed" />
        </FormSection>
      </div>
      <Input label="A field that the form checks" description="Leave it empty and take the part of it away to see an error above the form." {...form.field('hidden')} />
      <div className="flex gap-2">
        <Submit>Save changes</Submit>
        <Button onClick={() => form.reset()}>Cancel</Button>
      </div>
    </Form>
  )
}

function People() {
  const [list, setList] = useList({ search: '', role: '', letter: '', sort: 'name', dir: 'asc', page: 1 })
  const found = people
    .filter((one) => one.name.toLowerCase().includes(list.search.toLowerCase()) && (!list.role || one.role === list.role) && one.name.startsWith(list.letter))
    .sort((a, b) => a.name.localeCompare(b.name) * (list.dir === 'desc' ? -1 : 1))
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <SearchField label="Search people" value={list.search} onChange={(search) => setList({ search })} />
        <Select
          label="Role"
          hideLabel
          empty="Every role"
          selectClass="max-w-44"
          options={{ Student: 'Student', Teacher: 'Teacher' }}
          value={list.role}
          onChange={(role) => setList({ role })}
        />
      </div>
      <InitialsBar value={list.letter} onChange={(letter) => setList({ letter })} />
      <div className="mt-3">
        {found.length ? (
          <Table
            label="People"
            head={
              <>
                <SortHeader column="name" list={list} onChange={setList}>
                  Name
                </SortHeader>
                <th scope="col">Role</th>
                <th scope="col">Last seen</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </>
            }
          >
            {found.slice((list.page - 1) * 10, list.page * 10).map((one) => (
              <tr key={one.id}>
                <th scope="row">
                  <span className="flex items-center gap-2">
                    <Avatar name={one.name} />
                    <TextLink to="/dev/kit">{one.name}</TextLink>
                  </span>
                </th>
                <td>
                  <Badge tone={one.role === 'Teacher' ? 'info' : 'neutral'}>{one.role}</Badge>
                </td>
                <td>
                  <Time value={one.seen} />
                </td>
                <td>
                  <Menu trigger={<Button size="sm" variant="ghost" icon="ellipsis-vertical" aria-label={`Actions for ${one.name}`} />}>
                    <MenuItem icon="pencil-square" onSelect={() => toast(`Edit ${one.name}`)}>
                      Edit
                    </MenuItem>
                    <MenuItem icon="trash" danger confirm={`Remove ${one.name}?`} onSelect={() => toast('Removed.', 'success')}>
                      Remove
                    </MenuItem>
                  </Menu>
                </td>
              </tr>
            ))}
          </Table>
        ) : (
          <EmptyState icon="users" title="Nobody found" actions={<Button onClick={() => setList({ search: '', role: '', letter: '' })}>Clear filters</Button>}>
            Try other words.
          </EmptyState>
        )}
        <Pagination page={list.page} perPage={10} total={found.length} />
      </div>
    </>
  )
}

const rows = ['Read chapter 1', 'Essay', 'Quiz', 'Forum'].map((name, i) => ({ id: i + 1, name }))
type Weeks = Record<string, { id: number; name: string }[]>

function Sorting() {
  const [weeks, setWeeks] = useState<Weeks>({
    'Week 1': [
      { id: 11, name: 'Book' },
      { id: 12, name: 'Page' },
    ],
    'Week 2': [{ id: 13, name: 'Workshop' }],
    'Week 3': [],
  })
  const row = 'flex items-center gap-2 rounded-md border border-line bg-surface px-2 py-1'
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <SortableList
        items={rows}
        idOf={(item) => item.id}
        labelOf={(item) => item.name}
        onSort={(ids) => toast(`New order: ${ids.join(', ')}`)}
        className="flex flex-col gap-2"
        itemClass={row}
      >
        {(item, handle) => (
          <>
            {handle}
            <span>{item.name}</span>
          </>
        )}
      </SortableList>
      <Sortables
        onMove={({ id, from, to }) =>
          setWeeks((now) => {
            const item = now[String(from.group)]?.find((one) => one.id === id)
            if (!item) return now
            const next = { ...now, [String(from.group)]: (now[String(from.group)] ?? []).filter((one) => one.id !== id) }
            const target = [...(next[String(to.group)] ?? [])]
            target.splice(to.index, 0, item)
            return { ...next, [String(to.group)]: target }
          })
        }
      >
        <div className="flex flex-col gap-3">
          {Object.entries(weeks).map(([week, items]) => (
            <Card key={week}>
              <Heading level={3}>{week}</Heading>
              <SortableGroup id={week} count={items.length} className="mt-2 flex flex-col gap-2">
                {items.map((item, index) => (
                  <SortableItem key={item.id} id={item.id} index={index} group={week} label={item.name} className={row}>
                    {(handle) => (
                      <>
                        {handle}
                        {item.name}
                      </>
                    )}
                  </SortableItem>
                ))}
              </SortableGroup>
            </Card>
          ))}
        </div>
      </Sortables>
    </div>
  )
}

const waiting = { data: undefined, isPending: false, isFetching: false, error: new Error('no'), refetch: () => toast('Asked again') } as never

export default function DevKit() {
  const [view, setView] = useState<'cards' | 'list'>('cards')
  const [colour, setColour] = useState('red')
  const [on, setOn] = useState(true)
  const part = 'mt-10 mb-3'
  return (
    <>
      <CanEdit />
      <PageHeader
        title="The kit"
        breadcrumbs={[
          { label: 'Dashboard', to: '/dashboard' },
          { label: 'A course with a rather long name that has to be cut off somewhere', to: '/dev/kit' },
          { label: 'The kit' },
        ]}
        icon={<ActivityIcon icon="document-text" category="resource" />}
        actions={
          <>
            <Button icon="printer">Print</Button>
            <Button variant="primary" icon="plus">
              Add
            </Button>
          </>
        }
      >
        Every part of it, in every state.
      </PageHeader>
      <Tabs
        items={['Kit', 'Course', 'Participants', 'Grades', 'Activities', 'Question bank', 'Reports', 'Settings'].map((label, i) => ({
          label,
          url: i ? `/dev/kit/${i}` : '/dev/kit',
        }))}
      />

      <Heading className={part}>Buttons</Heading>
      <div className="flex flex-wrap items-center gap-2">
        <Button>Default</Button>
        <Button variant="primary">Primary</Button>
        <Button variant="danger" confirm="Delete this course?">
          Delete
        </Button>
        <Button variant="ghost">Ghost</Button>
        <Button busy>Busy</Button>
        <Button disabled>Disabled</Button>
        <Button icon="pencil-square" aria-label="Edit" />
        <Button size="sm">Small</Button>
        <Button size="xs">Tiny</Button>
        <Button iconEnd="chevron-down">More</Button>
        <TextLink to="/dev/kit">A link</TextLink>
        <LinkButton onClick={() => toast('Pressed', 'success')}>Looks like a link</LinkButton>
        <Tooltip text="Words for an icon">
          <Button icon="star" variant="ghost" aria-label="Star" />
        </Tooltip>
        <Help>A short explanation.</Help>
      </div>

      <Heading className={part}>Things that open</Heading>
      <div className="flex flex-wrap items-center gap-2">
        <Modal title="Add a group" description="People can be in more than one." trigger={<Button>Dialog</Button>}>
          {(close) => (
            <>
              <Input label="Name" autoFocus />
              <ModalButtons>
                <ModalClose>
                  <Button>Cancel</Button>
                </ModalClose>
                <Button variant="primary" onClick={close}>
                  Add
                </Button>
              </ModalButtons>
            </>
          )}
        </Modal>
        <Menu trigger={<Button iconEnd="chevron-down">Menu</Button>} align="start">
          <MenuLabel>Colour</MenuLabel>
          <MenuChoice value={colour} onChange={setColour} options={{ red: 'Red', blue: 'Blue' }} />
          <MenuSeparator />
          <MenuSwitch value={on} onChange={setOn}>
            Show hidden
          </MenuSwitch>
          <MenuMore label="Move to" icon="folder">
            <MenuItem>Week 1</MenuItem>
            <MenuItem>Week 2</MenuItem>
          </MenuMore>
          <MenuItem disabled>Not now</MenuItem>
          <MenuItem icon="trash" danger confirm="Delete it?" onSelect={() => toast('Deleted.', 'success')}>
            Delete
          </MenuItem>
        </Menu>
        <Popup label="Notifications" trigger={<Button icon="bell">Popup</Button>}>
          <p className="p-4">Nothing new.</p>
        </Popup>
        <Button onClick={() => toast('Saved.', 'success')}>Toast</Button>
        <Button onClick={() => toast('That did not work.', 'danger')}>Bad toast</Button>
      </div>

      <Heading className={part}>Messages</Heading>
      <div className="flex flex-col gap-3">
        {tones.map((tone) => (
          <Alert key={tone} tone={tone} dismissible={tone === 'info'}>
            A message that is {tone}.
          </Alert>
        ))}
        <div className="flex flex-wrap gap-2">
          {tones.map((tone) => (
            <Badge key={tone} tone={tone}>
              {tone}
            </Badge>
          ))}
        </div>
        <Loading />
        <Load query={waiting}>{() => null}</Load>
      </div>

      <Heading className={part}>Cards</Heading>
      <Segments label="View" value={view} onChange={setView} options={{ cards: 'Cards', list: 'List' }} />
      <div className="mt-3 grid gap-4 md:grid-cols-2">
        <Card>
          <Progress label="Progress" value={64} />
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Avatar name="Ana Maria Reyes" size={48} />
            {['assessment', 'collaboration', 'communication', 'interactive', 'resource', 'other'].map((kind) => (
              <ActivityIcon key={kind} icon="document-text" category={kind} size={36} />
            ))}
          </div>
        </Card>
        <Block title="A block" actions={<Button size="sm" variant="ghost" icon="cog-6-tooth" aria-label="Settings" />}>
          <FileList files={[{ id: 1, name: 'A file with a very long name that does not fit in the card at all.pdf', size: '1.2 MB', url: '/files/1' }]} />
        </Block>
        <Card>
          <EmptyState icon="inbox" title="No messages yet" actions={<Button variant="primary">Write one</Button>}>
            They stand here when somebody writes to you.
          </EmptyState>
        </Card>
        <Card>
          <Markdown text={words} />
        </Card>
      </div>

      <Heading className={part}>A table</Heading>
      <People />

      <Heading className={part}>A form</Heading>
      <Forms />

      <Heading className={part}>Put in order</Heading>
      <Sorting />

      <Heading className={part}>Icons</Heading>
      <p className="flex gap-3">
        <Icon name="academic-cap" size={16} />
        <Icon name="academic-cap" size={20} />
        <Icon name="academic-cap" />
        <Icon name="no-such-icon" />
      </p>

      <BlockDrawer open header={<span className="font-bold">Blocks</span>}>
        <div className="flex flex-col gap-4">
          <Block title="Calendar">
            <p>Nothing planned.</p>
          </Block>
          <Block title="People">
            <p>Three online.</p>
          </Block>
        </div>
      </BlockDrawer>
      <StickyFooter>
        <Button variant="primary">Save all</Button>
        <Button>Cancel</Button>
      </StickyFooter>
    </>
  )
}
