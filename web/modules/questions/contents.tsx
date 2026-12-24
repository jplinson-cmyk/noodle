import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { maxPointsInput, perPageInput } from '../../../shared/questions-pages.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, queryClient, trpc } from '../../app/api.ts'
import {
  Alert,
  Button,
  Checkbox,
  EmptyState,
  Form,
  Input,
  LinkButton,
  Menu,
  MenuItem,
  Modal,
  ModalButtons,
  ModalClose,
  Select,
  SortableGroup,
  Sortables,
  Submit,
  TextLink,
  useForm,
} from '../../ui/index.ts'
import { BankDialog, RandomDialog } from './add-dialogs.tsx'
import { formSays, says, useKeepFocus, useSavedAtOnce } from './parts.tsx'
import { type Section, type Slot, SlotRow } from './slot-row.tsx'
import { TypeChooser } from './type-chooser.tsx'

type Contents = Answer['questions']['contents']['show']
/** The dialog that is open. page: where the questions go, null for the end. slot: the random question that changes. */
type Dialog = { what: 'type' | 'bank' | 'random'; page: number | null; slot?: Slot }

/** "Questions" of a quiz: what it contains, in which order and on which page. */
export default function QuizContents() {
  const activityId = useNumber('activity')
  const contents = useQuery(trpc.questions.contents.show.queryOptions({ activityId }))
  return (
    <ActivityPage activityId={activityId} query={contents} heading="Questions">
      {(data) => <Editor activityId={activityId} data={data} />}
    </ActivityPage>
  )
}

/** The list as it will be after a drag, so that the question does not jump back until the server has answered. */
function dropped(data: Contents, slotId: number, page: number, to: number): Contents {
  const moved = data.sections.flatMap((section) => section.slots).find((slot) => slot.id === slotId)
  if (!moved) return data
  const sections = data.sections.map((section) => {
    const rest = section.slots.filter((slot) => slot.id !== slotId)
    if (!section.slots.some((slot) => slot.page === page)) return { ...section, slots: rest }
    const before = rest.filter((slot) => slot.page < page).length
    return { ...section, slots: rest.toSpliced(before + to, 0, { ...moved, page }) }
  })
  return { ...data, sections }
}

function Editor({ activityId, data }: { activityId: number; data: Contents }) {
  const slots = data.sections.flatMap((section) => section.slots)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const close = () => setDialog(null)
  /** Null: nobody is selecting. */
  const [ticked, setTicked] = useState<number[] | null>(null)
  const selected = slots.map((slot) => slot.id).filter((id) => ticked?.includes(id))
  const pressed = useKeepFocus(data)

  const { mutate: drop } = useMutation(trpc.questions.contents.drop.mutationOptions(says))
  const { mutate: remove } = useMutation(trpc.questions.contents.remove.mutationOptions(says))
  const { mutate: addSection } = useMutation(
    trpc.questions.contents.addSection.mutationOptions({
      ...says,
      onSuccess(added, sent) {
        says.onSuccess(added, sent)
        if (added.id !== null) pressed.current = `section-${added.id}`
      },
    }),
  )
  const removeSlots = (slotIds: number[]) => {
    pressed.current = 'question-count'
    remove({ activityId, slotIds })
  }

  return (
    <>
      {!data.visible && (
        <Alert className="mb-4">
          This quiz is hidden from students. Show it when it is ready.{' '}
          <TextLink to={`/activities/${activityId}/edit`} className="underline">
            Quiz settings
          </TextLink>
        </Alert>
      )}
      {data.problem && (
        <Alert tone="danger" className="mb-4">
          {data.problem} Students cannot start an attempt until this is fixed.
        </Alert>
      )}
      <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
        <p id="question-count" tabIndex={-1} className="outline-none">
          Questions: {data.count}
          <span className="block text-sm text-muted">Changes apply to new attempts only. Attempts already started keep what they have.</span>
        </p>
        <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
          <MaxPoints activityId={activityId} max={data.max_points} />
          <p className="py-1">Total of marks: {data.total.toFixed(2)}</p>
        </div>
      </div>
      {slots.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Modal title="Repaginate" size="sm" trigger={<Button>Repaginate</Button>}>
            {(close) => <Repaginate activityId={activityId} perPage={data.per_page} close={close} />}
          </Modal>
          <Button aria-pressed={ticked !== null} onClick={() => setTicked(ticked ? null : [])}>
            {ticked ? 'Stop selecting' : 'Select multiple items'}
          </Button>
          {ticked && (
            <>
              <Button
                variant="danger"
                disabled={selected.length === 0}
                confirm="Remove the selected questions from this quiz? They stay in the question bank."
                onClick={() => removeSlots(selected)}
              >
                Delete selected
              </Button>
              <span className="flex gap-2 text-sm">
                <LinkButton onClick={() => setTicked(slots.map((slot) => slot.id))}>Select all</LinkButton>
                <span aria-hidden="true">/</span>
                <LinkButton onClick={() => setTicked([])}>Deselect all</LinkButton>
              </span>
            </>
          )}
          {!data.problem && (
            <Button to={`/activities/${activityId}/preview`} icon="eye" className="sm:ms-auto">
              Preview quiz
            </Button>
          )}
        </div>
      )}

      <Sortables
        onMove={({ id, to }) => {
          const [slotId, page] = [Number(id), Number(to.group)]
          const { queryKey } = trpc.questions.contents.show.queryOptions({ activityId })
          queryClient.setQueryData(queryKey, (now) => now && dropped(now, slotId, page, to.index))
          drop({ activityId, slotId, page, to: to.index }, { onError: () => queryClient.invalidateQueries({ queryKey }) })
        }}
      >
        {data.sections.map((section, index) => {
          const add = (page: number | null) => (
            <AddMenu page={page} lastPage={data.lastPage} section={section} open={(what) => setDialog({ what, page })} addSection={(page) => addSection({ activityId, page })} />
          )
          const pages = [...new Set(section.slots.map((slot) => slot.page))]
          return (
            <section key={section.id} aria-label={section.heading || 'Section without a heading'} className="mb-6">
              <SectionHeading activityId={activityId} section={section} first={index === 0} />
              <div className="rounded-b-md border border-t-0 border-line p-2 sm:p-3">
                {slots.length === 0 ? (
                  <EmptyState icon="question-mark-circle" title="No questions yet">
                    Write a new question or pick some from the question bank.
                  </EmptyState>
                ) : (
                  section.slots.length === 0 && <p className="p-3 text-muted">This section has no questions. Move one here or delete the heading.</p>
                )}
                {pages.map((page) => {
                  const onPage = section.slots.filter((slot) => slot.page === page)
                  return (
                    <div key={page} className="mb-3">
                      <h3 className="px-1 py-1 text-sm font-semibold text-muted">Page {page}</h3>
                      <SortableGroup id={page} count={onPage.length} className="space-y-1">
                        {onPage.map((slot, place) => (
                          <SlotRow
                            key={slot.id}
                            activityId={activityId}
                            courseId={data.courseId}
                            slot={slot}
                            place={place}
                            last={slot === slots.at(-1)}
                            // A break sits between two questions of one section, so the first of a section always starts a page.
                            canBreak={slot !== section.slots[0]}
                            pressed={pressed}
                            tick={
                              ticked && {
                                value: selected.includes(slot.id),
                                onChange: (yes) => setTicked(yes ? [...selected, slot.id] : selected.filter((id) => id !== slot.id)),
                              }
                            }
                            changeRandom={() => setDialog({ what: 'random', page: null, slot })}
                            remove={() => removeSlots([slot.id])}
                          />
                        ))}
                      </SortableGroup>
                      {page < data.lastPage && add(page)}
                    </div>
                  )
                })}
                {index === data.sections.length - 1 && add(null)}
              </div>
            </section>
          )
        })}
      </Sortables>

      <TypeChooser
        create={dialog?.what === 'type' ? `/courses/${data.courseId}/questions/create?quiz=${activityId}${dialog.page === null ? '' : `&page=${dialog.page}`}` : null}
        onClose={close}
      />
      <Modal title="Add from question bank" size="lg" open={dialog?.what === 'bank'} onOpenChange={close}>
        {dialog && <BankDialog activityId={activityId} page={dialog.page} close={close} />}
      </Modal>
      <Modal title={dialog?.slot ? 'Edit random question' : 'Add a random question'} open={dialog?.what === 'random'} onOpenChange={close}>
        {dialog && <RandomDialog activityId={activityId} page={dialog.page} slotId={dialog.slot?.id ?? null} random={dialog.slot?.random ?? null} close={close} />}
      </Modal>
    </>
  )
}

function MaxPoints({ activityId, max }: { activityId: number; max: number }) {
  const form = useForm(maxPointsInput, trpc.questions.contents.saveMaxPoints.mutationOptions(formSays), {
    values: { max_points: max },
    input: (values) => ({ activityId, ...values }),
  })
  return (
    <Form form={form} className="flex flex-wrap items-end gap-2">
      <Input type="number" min={0} step="any" size="sm" inputClass="w-28" label="Maximum grade" {...form.field('max_points')} />
      <Submit size="sm" variant="default" aria-label="Save maximum grade" />
    </Form>
  )
}

function Repaginate({ activityId, perPage, close }: { activityId: number; perPage: number; close: () => void }) {
  const form = useForm(perPageInput, trpc.questions.contents.repaginate.mutationOptions(formSays), {
    values: { per_page: perPage },
    input: (values) => ({ activityId, ...values }),
    done: close,
  })
  const counts = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, ...(perPage > 10 ? [perPage] : [])]
  return (
    <Form form={form}>
      <Select
        label="Questions per page"
        options={[...counts.map((count) => ({ value: count, label: String(count) })), { value: 0, label: 'All questions on one page' }]}
        {...form.field('per_page')}
      />
      <ModalButtons>
        <ModalClose>
          <Button>Cancel</Button>
        </ModalClose>
        <Submit>Go</Submit>
      </ModalButtons>
    </Form>
  )
}

/** The name and the switch of a section are saved at once. */
function SectionHeading({ activityId, section: { id, heading, shuffle }, first }: { activityId: number; section: Section; first: boolean }) {
  const [text, setText] = useState(heading)
  useEffect(() => setText(heading), [heading])
  const { mutate: rename } = useMutation(trpc.questions.contents.renameSection.mutationOptions(says))
  const { mutate: mix } = useMutation(trpc.questions.contents.shuffleSection.mutationOptions(says))
  const { mutate: remove } = useMutation(trpc.questions.contents.removeSection.mutationOptions(says))
  const at = { activityId, sectionId: id }
  const mixed = useSavedAtOnce(shuffle, (shuffle, options) => mix({ ...at, shuffle }, options))
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-t-md border border-line bg-sunk px-3 py-2">
      <input
        id={`section-${id}`}
        maxLength={200}
        value={text}
        placeholder="Section heading (optional)"
        aria-label="Section heading"
        onChange={(event) => setText(event.target.value)}
        onBlur={() => text.trim() !== heading && rename({ ...at, heading: text })}
        onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
        className="w-full rounded-sm border border-transparent bg-transparent px-2 py-1.5 text-lg font-bold hover:border-line-strong focus:border-line-strong focus:bg-surface sm:w-auto sm:flex-1"
      />
      <Checkbox label="Shuffle" {...mixed} />
      {!first && (
        <Button
          size="sm"
          variant="ghost"
          icon="trash"
          aria-label={`Delete heading ${heading}`}
          confirm="Delete this heading? Its questions join the section above."
          onClick={() => remove(at)}
        />
      )}
    </div>
  )
}

/** The Add menu under a page. page: null at the end of the quiz. */
function AddMenu({
  page,
  lastPage,
  section,
  open,
  addSection,
}: {
  page: number | null
  lastPage: number
  section: Section
  open: (what: Dialog['what']) => void
  addSection: (page: number) => void
}) {
  const headingPage = page ?? lastPage
  // A heading starts a page, so a page that already starts a section cannot get another one.
  const canHead = section.slots[0] !== undefined && section.slots[0].page !== headingPage
  return (
    <div className="mt-2 flex justify-end">
      <Menu
        trigger={
          <Button size="sm" icon="plus" aria-label={page === null ? 'Add at the end' : `Add to page ${page}`}>
            Add
          </Button>
        }
      >
        <MenuItem icon="plus" onSelect={() => open('type')}>
          a new question
        </MenuItem>
        <MenuItem icon="folder" onSelect={() => open('bank')}>
          from question bank
        </MenuItem>
        <MenuItem icon="arrow-path-rounded-square" onSelect={() => open('random')}>
          a random question
        </MenuItem>
        {canHead ? (
          <MenuItem icon="h1" onSelect={() => addSection(headingPage)}>
            a new section heading above page {headingPage}
          </MenuItem>
        ) : (
          // After the menu, which gives the focus back to its button.
          <MenuItem icon="h1" onSelect={() => setTimeout(() => document.getElementById(`section-${section.id}`)?.focus(), 50)}>
            a new section heading
          </MenuItem>
        )}
      </Menu>
    </div>
  )
}
