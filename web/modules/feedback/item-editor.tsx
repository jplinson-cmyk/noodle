import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { z } from 'zod'
import {
  blankItem,
  type Choice,
  type Item,
  type ItemForm,
  type ItemType,
  informations,
  isAsked,
  itemForm,
  itemTypes,
  mostChoices,
  newChoice,
  styles,
} from '../../../shared/feedback.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Button, Card, Checkbox, FieldGroup, Form, Heading, Input, MarkdownField, Select, Submit, useForm } from '../../ui/index.ts'

type Fields = Omit<Item, 'id'>
/** The form holds the fields of every type. The schema takes the ones of this type and leaves the others. */
const schema = itemForm as unknown as z.ZodType<ItemForm, Fields>

/** Adds a question, or changes the one that is given. */
export function ItemEditor({
  activityId,
  type,
  item,
  onClose,
}: {
  activityId: number
  type: ItemType
  item?: Answer['feedback']['questions']['items'][number]
  onClose: () => void
}) {
  const [blank] = useState<Fields>(() => ({ ...blankItem(type), choices: [1, 2, 3].map(newChoice) }))
  const form = useForm(schema, trpc.feedback.saveItem.mutationOptions(), {
    values: item ?? blank,
    input: (values) => ({ activityId, itemId: item?.id ?? null, item: values as ItemForm }),
    saved: 'Saved.',
    done: onClose,
  })
  const { choices, style } = form.values
  const [stays, setStays] = useState(false)
  const card = useRef<HTMLDivElement>(null)

  // Later too: the menu still has a timer of its own.
  useEffect(() => {
    const timer = setTimeout(() => card.current?.querySelector<HTMLElement>('textarea')?.focus())
    return () => clearTimeout(timer)
  }, [])

  const change = (choices: Choice[], focus: string) => {
    setStays(false)
    flushSync(() => form.set('choices', choices))
    document.getElementById(focus)?.focus()
  }
  const add = () => {
    const next = newChoice(choices.length + 1)
    change([...choices, next], `option-${next.id}`)
  }

  return (
    <Card ref={card} role="region" aria-label={itemTypes[type]}>
      <Form form={form}>
        <Heading level={3}>{itemTypes[type]}</Heading>
        <MarkdownField
          rows={3}
          maxLength={10_000}
          required={type !== 'information'}
          label={type === 'label' ? 'Text' : type === 'information' ? 'Text (optional)' : 'Question'}
          {...form.field('prompt')}
        />

        {type === 'information' && <Select label="Information to show" options={informations} selectClass="max-w-md" {...form.field('shows')} />}

        {(type === 'choice' || type === 'rated') && (
          <>
            <Select
              label="Kind of question"
              options={type === 'choice' ? styles : { radio: styles.radio, dropdown: styles.dropdown }}
              selectClass="max-w-md"
              {...form.field('style')}
            />
            {style !== 'dropdown' && <Checkbox label="Show the options side by side" {...form.field('horizontal')} />}
            <FieldGroup label="Options" error={stays ? 'People have picked this option, so it has to stay.' : form.field('choices').error}>
              {choices.map(({ id }, i) => (
                <div key={id} className="flex items-start gap-2">
                  {type === 'rated' && (
                    <Input type="number" step="any" className="w-24 shrink-0" label={`Number for option ${i + 1}`} hideLabel {...form.field(`choices.${i}.value`)} />
                  )}
                  <Input id={`option-${id}`} className="min-w-0 flex-1" maxLength={500} label={`Option ${i + 1}`} hideLabel {...form.field(`choices.${i}.text`)} />
                  <Button
                    variant="ghost"
                    icon="x-mark"
                    aria-label={`Remove option ${i + 1}`}
                    disabled={choices.length <= 2}
                    onClick={() => (item?.picked.includes(id) ? setStays(true) : change(choices.toSpliced(i, 1), 'add-option'))}
                  />
                </div>
              ))}
              {choices.length < mostChoices && (
                <Button size="sm" icon="plus" id="add-option" className="self-start" onClick={add}>
                  Add option
                </Button>
              )}
            </FieldGroup>
          </>
        )}

        {type === 'numeric' && (
          <div className="grid gap-6 sm:grid-cols-2">
            <Input type="number" step="any" label="Lowest number (optional)" {...form.field('min')} />
            <Input type="number" step="any" label="Highest number (optional)" {...form.field('max')} />
          </div>
        )}
        {type === 'short_text' && <Input type="number" min={1} max={255} inputClass="max-w-40" label="Most characters" {...form.field('max_length')} />}

        {isAsked(type) && (
          <>
            <Checkbox label="Required" {...form.field('is_required')} />
            <Input label="Label (optional)" maxLength={50} description="A short name for this question in reports and exports." {...form.field('label')} />
          </>
        )}

        <div className="flex flex-wrap gap-2">
          <Submit />
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </Form>
    </Card>
  )
}
