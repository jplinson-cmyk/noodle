import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { questionTypes } from '../../../shared/questions.ts'
import { counted, mostPicked, mostRandom, pickedInput, randomInput } from '../../../shared/questions-pages.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Badge, Button, Checkbox, CheckboxGroup, ErrorText, Form, Icon, Input, Load, ModalButtons, ModalClose, SearchField, Select, Submit, useForm } from '../../ui/index.ts'
import { categoryOptions, formSays } from './parts.tsx'

/** Where the questions go. page: null for the end. */
type Props = { activityId: number; page: number | null; close: () => void }

const Buttons = ({ children }: { children: string }) => (
  <ModalButtons>
    <ModalClose>
      <Button>Cancel</Button>
    </ModalClose>
    <Submit>{children}</Submit>
  </ModalButtons>
)

export function BankDialog({ activityId, page, close }: Props) {
  const [look, setLook] = useState({ categoryId: null as number | null, subcategories: true, search: '' })
  const offered = useQuery(trpc.questions.contents.offered.queryOptions({ activityId, ...look }, { placeholderData: keepPreviousData }))
  const form = useForm(pickedInput, trpc.questions.contents.add.mutationOptions(formSays), {
    values: { picked: [] },
    input: ({ picked }) => ({ activityId, page, picked }),
    done: close,
  })
  const { picked } = form.values
  return (
    <Load query={offered}>
      {({ category_id, categories, questions }) => (
        <Form form={form} className="space-y-4">
          <Select label="Category" options={categoryOptions(categories)} value={category_id} onChange={(categoryId: number) => setLook({ ...look, categoryId })} />
          <Checkbox label="Also show questions from subcategories" value={look.subcategories} onChange={(subcategories: boolean) => setLook({ ...look, subcategories })} />
          <SearchField value={look.search} onChange={(search) => setLook({ ...look, search })} />
          <fieldset aria-label="Questions" className="max-h-80 overflow-y-auto rounded-md border border-line">
            {questions.length === 0 && <p className="p-4 text-muted">No ready questions here.</p>}
            {questions.map(({ id, type, name, text, in_quiz }) => (
              <label key={id} className={`flex items-start gap-3 border-b border-line px-3 py-2 last:border-0 ${in_quiz ? 'text-muted' : ''}`}>
                <input
                  type="checkbox"
                  className="choice mt-1"
                  disabled={in_quiz}
                  checked={picked.includes(id)}
                  onChange={(event) => form.set('picked', event.target.checked ? [...picked, id] : picked.filter((one) => one !== id))}
                />
                <Icon name={questionTypes[type].icon} size={20} className="mt-0.5 shrink-0 text-muted" />
                <span className="min-w-0 wrap-anywhere">
                  <span className="font-medium">{name}</span>{' '}
                  <span className="text-sm text-muted">
                    {questionTypes[type].label}. {text}
                  </span>{' '}
                  {in_quiz && <Badge>Already in this quiz</Badge>}
                </span>
              </label>
            ))}
          </fieldset>
          {questions.length === mostPicked && <p className="text-sm text-muted">Only the newest {mostPicked} are shown. Search to find older ones.</p>}
          <ErrorText>{form.errors.picked}</ErrorText>
          <Buttons>Add selected questions to the quiz</Buttons>
        </Form>
      )}
    </Load>
  )
}

type Random = NonNullable<Answer['questions']['contents']['show']['sections'][number]['slots'][number]['random']>

/** slotId: the random question that changes, with what it draws from now. Null for a new one. */
export function RandomDialog({ activityId, page, slotId, random, close }: Props & { slotId: number | null; random: Random | null }) {
  const add = trpc.questions.contents.addRandom.mutationOptions(formSays)
  const change = trpc.questions.contents.changeRandom.mutationOptions(formSays)
  const form = useForm(randomInput, (slotId === null ? add : change) as typeof add, {
    // Without a category the server names the usual one.
    values: { category_id: (random?.category_id ?? null) as number, subcategories: random?.subcategories ?? true, tags: random?.tags ?? [], count: 1 },
    input: (values) => ({ activityId, page, slotId, ...values }),
    done: close,
  })
  const { category_id, subcategories, tags } = form.values
  const pool = useQuery(trpc.questions.contents.pool.queryOptions({ activityId, category_id, subcategories, tags, slotId }, { placeholderData: keepPreviousData }))
  return (
    <Load query={pool}>
      {(pool) => (
        <Form form={{ ...form, submit: () => form.submit({ category_id: category_id ?? pool.category_id }) }} className="space-y-4">
          <Select label="Category" options={categoryOptions(pool.categories)} {...form.field('category_id')} value={category_id ?? pool.category_id} />
          <Checkbox label="Include subcategories" {...form.field('subcategories')} />
          {/* Also a chosen tag that no question has any more, or it could never be taken off. */}
          {pool.tags.length + tags.length > 0 && (
            <div className="max-h-48 overflow-y-auto">
              <CheckboxGroup
                label="Only questions with all of these tags"
                inline
                options={[...new Set([...pool.tags, ...tags])].map((tag) => ({ value: tag, label: tag }))}
                {...form.field('tags')}
              />
            </div>
          )}
          <p aria-live="polite">{counted(pool.left, ':count ready question is left to draw.', ':count ready questions are left to draw.')}</p>
          {slotId === null && <Input type="number" min={1} max={mostRandom} inputClass="max-w-32" label="Number of random questions" {...form.field('count')} />}
          <Buttons>{slotId === null ? 'Add random question' : 'Save changes'}</Buttons>
        </Form>
      )}
    </Load>
  )
}
