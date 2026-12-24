import { type ReactNode, useId } from 'react'
import { type Choice, filesText, type Gap, maxFiles, type Question, type Response } from '../../../shared/questions.ts'
import { Button, CheckboxGroup, cx, ErrorText, FieldGroup, Input, Markdown, MarkdownField, RadioGroup, Select, Textarea } from '../../ui/index.ts'
import { GappedText } from './gapped-text.tsx'
import { useKeepFocus } from './parts.tsx'

type Props = {
  question: Question
  /** What is filled in. Null: nothing yet. */
  value: Response | null
  /** Gets the whole response, after every change. */
  onChange: (response: Response) => void
  /** No more changes. */
  locked?: boolean
  error?: string
  /** What stands under an essay that takes files. Without it the rules are told, because files belong to an attempt. */
  files?: ReactNode
}

/** One question to answer, in an attempt or a preview. */
export function QuestionInput(props: Props) {
  const { question, value, onChange, locked, error } = props
  if (question.gaps) {
    const gaps = new Map(question.gaps.map((gap) => [gap.id, gap]))
    return (
      <div className="space-y-4">
        <Hint question={question} />
        <GappedText
          text={question.prompt}
          gap={(id) => {
            const gap = gaps.get(id)
            const change = (answer: string | string[]) => onChange({ gaps: { ...value?.gaps, [id]: answer } })
            return gap ? <GapInput gap={gap} value={value?.gaps?.[id]} onChange={change} locked={locked} /> : `[[${id}]]`
          }}
        />
        <ErrorText>{error}</ErrorText>
      </div>
    )
  }
  return (
    <div className="space-y-4">
      <Markdown text={question.prompt} />
      <Fields {...props} />
    </div>
  )
}

const Hint = ({ question }: { question: Question }) => <p className="text-sm text-muted">{hintOf(question)}</p>

function hintOf({ type, unit_input, format }: Question): string {
  switch (type) {
    case 'single_choice':
    case 'true_false':
      return 'Choose one.'
    case 'multiple_choice':
      return 'Choose all that apply.'
    case 'short_answer':
      return 'Type a short answer.'
    case 'numeric':
      if (unit_input === 'text') return 'Type a number and its unit, such as 3.14 m.'
      return unit_input === 'select' ? 'Type a number and choose its unit.' : 'Type a number, such as 3.14.'
    case 'essay':
      return format === 'none' ? 'Add your answer as a file. A person marks this question.' : 'Write your answer. A person marks this question.'
    case 'matching':
      return 'Choose an answer for each item.'
    case 'ordering':
      return 'Use the arrows to put the items in order, first at the top.'
    case 'gap_select':
      return 'Choose a word for each gap.'
    case 'cloze':
      return 'Fill in each gap.'
    default:
      return ''
  }
}

const letter = (index: number, first: string) => String.fromCharCode(first.charCodeAt(0) + (index % 26))
const numbers = {
  abc: (index: number) => `${letter(index, 'a')}. `,
  ABCD: (index: number) => `${letter(index, 'A')}. `,
  '123': (index: number) => `${index + 1}. `,
  none: () => '',
}

function Fields({ question, value, onChange, locked, error, files }: Props) {
  const { type, options = [], instructions = true, unit_input } = question
  const text = { label: instructions ? hintOf(question) : 'Your answer', hideLabel: !instructions, error }
  const choices = options.map((option, index) => ({ value: option.id, label: numbers[question.numbering ?? 'none'](index) + option.text }))
  switch (type) {
    case 'single_choice':
    case 'true_false':
      return <RadioGroup {...text} options={choices} disabled={locked} value={value?.selected?.[0]} onChange={(id: string) => onChange({ selected: [id] })} />
    case 'multiple_choice':
      return <CheckboxGroup {...text} options={choices} disabled={locked} value={value?.selected} onChange={(ids: string[]) => onChange({ selected: ids })} />
    case 'short_answer':
      return <Input {...text} className="max-w-md" autoComplete="off" readOnly={locked} value={value?.text} onChange={(text: string) => onChange({ text })} />
    case 'numeric':
      if (unit_input !== 'select') {
        return (
          <Input
            {...text}
            className="max-w-md"
            autoComplete="off"
            inputMode={unit_input ? 'text' : 'decimal'}
            readOnly={locked}
            value={value?.text}
            onChange={(text: string) => onChange({ text })}
          />
        )
      }
      return (
        <FieldGroup {...text}>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              label="Number"
              hideLabel
              className="w-40"
              autoComplete="off"
              inputMode="decimal"
              readOnly={locked}
              value={value?.text}
              onChange={(text: string) => onChange({ ...value, text })}
            />
            <Select
              label="Unit"
              hideLabel
              options={(question.units ?? []).map((unit) => ({ value: unit, label: unit }))}
              empty="Choose a unit"
              disabled={locked}
              value={value?.unit}
              onChange={(unit: string | null) => onChange({ ...value, unit: unit ?? '' })}
            />
          </div>
        </FieldGroup>
      )
    case 'matching':
      return (
        <FieldGroup {...text}>
          {question.stems?.map((stem) => (
            <Select
              key={stem.id}
              label={stem.text}
              className="gap-x-4 gap-y-1 sm:grid-cols-2 sm:items-center"
              options={choices}
              empty="Choose..."
              disabled={locked}
              value={value?.pairs?.[stem.id]}
              onChange={(option: string | null) => {
                const { [stem.id]: _, ...others } = value?.pairs ?? {}
                onChange({ pairs: option === null ? others : { ...others, [stem.id]: option } })
              }}
            />
          ))}
        </FieldGroup>
      )
    case 'ordering':
      return <OrderInput {...text} items={question.items ?? []} order={value?.order} onChange={(order) => onChange({ order })} locked={locked} />
    case 'essay':
      return <EssayInput {...text} question={question} value={value} onChange={onChange} locked={locked} files={files} />
    default:
      return null
  }
}

type Text = { label: string; hideLabel?: boolean; error?: string }

function EssayInput({ question, value, onChange, locked, files, ...text }: Omit<Props, 'error'> & Text) {
  const { format = 'plain', lines = 10, template = '' } = question
  const own = { ...text, rows: lines, value: value?.text ?? template, onChange: (text: string) => onChange({ text }) }
  return (
    <>
      {format === 'none' ? (
        <>
          <Hint question={question} />
          <ErrorText>{text.error}</ErrorText>
        </>
      ) : format.startsWith('editor') && !locked ? (
        <MarkdownField {...own} />
      ) : (
        <Textarea {...own} readOnly={locked} className={cx(format === 'monospaced' && 'font-mono')} />
      )}
      {maxFiles(question) > 0 && !locked && (files ?? <p className="text-sm text-muted">{filesText(question)} Files can only be added in a real attempt.</p>)}
    </>
  )
}

function OrderInput({ items, order, onChange, locked, ...text }: { items: Choice[]; order?: string[]; onChange: (order: string[]) => void; locked?: boolean } & Text) {
  const now = order?.length ? order.flatMap((id) => items.find((item) => item.id === id) ?? []) : items
  // Two questions on one page can have items with the same id.
  const own = useId()
  const pressed = useKeepFocus(order)
  const shift = (from: number, by: -1 | 1) => {
    const ids = now.map((item) => item.id)
    const [id] = ids.splice(from, 1) as [string]
    ids.splice(from + by, 0, id)
    pressed.current = `${own}-${id}-${by}`
    onChange(ids)
  }
  const step = ({ id, text }: Choice, index: number, by: -1 | 1) => {
    const atEnd = !now[index + by]
    return (
      <Button
        size="sm"
        id={`${own}-${id}-${by}`}
        icon={by < 0 ? 'arrow-up' : 'arrow-down'}
        aria-label={`Move ${by < 0 ? 'up' : 'down'}: ${text}`}
        // Not disabled: that would take the focus away at the top and at the bottom.
        aria-disabled={atEnd}
        className="aria-disabled:opacity-40"
        onClick={() => atEnd || shift(index, by)}
      />
    )
  }
  return (
    <FieldGroup {...text}>
      <ol className="space-y-2">
        {now.map((item, index) => (
          <li key={item.id} className="flex items-center gap-2 rounded-md border border-line bg-surface p-2">
            <span className="w-6 shrink-0 text-center text-sm text-muted">{index + 1}</span>
            <span className="min-w-0 flex-1 wrap-anywhere">{item.text}</span>
            {!locked && step(item, index, -1)}
            {!locked && step(item, index, 1)}
          </li>
        ))}
      </ol>
    </FieldGroup>
  )
}

/** One gap inside a text. */
function GapInput({
  gap: { id, kind, options = [], inline },
  value,
  onChange,
  locked,
}: {
  gap: Gap
  value?: string | string[]
  onChange: (value: string | string[]) => void
  locked?: boolean
}) {
  const name = `Gap ${id}`
  const small = 'control inline-block h-9 max-w-full align-middle leading-normal'
  if (kind === 'select') {
    return (
      <select aria-label={name} disabled={locked} value={value ?? ''} onChange={(event) => onChange(event.target.value)} className={`${small} w-auto ps-2`}>
        <option value="">Choose...</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.text}
          </option>
        ))}
      </select>
    )
  }
  if (kind === 'text' || kind === 'number') {
    return (
      <input
        aria-label={name}
        autoComplete="off"
        inputMode={kind === 'number' ? 'decimal' : undefined}
        readOnly={locked}
        value={value ?? ''}
        onChange={(event) => onChange(event.target.value)}
        className={`${small} w-36 px-2`}
      />
    )
  }
  const picked = [value ?? []].flat()
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset may not stand inside a paragraph
    <span role="group" aria-label={name} className={cx('my-1 inline-flex gap-x-4 gap-y-1 align-middle', inline ? 'flex-wrap' : 'flex-col')}>
      {options.map((option) => (
        <label key={option.id} className="inline-flex items-center gap-2 leading-normal">
          <input
            type={kind === 'radio' ? 'radio' : 'checkbox'}
            className="choice"
            disabled={locked}
            checked={picked.includes(option.id)}
            onChange={(event) => onChange(kind === 'radio' ? option.id : event.target.checked ? [...picked, option.id] : picked.filter((one) => one !== option.id))}
          />
          {option.text}
        </label>
      ))}
    </span>
  )
}
