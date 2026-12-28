import { useId } from 'react'
import { choiceText, type Given, type Item, isAsked, longestText } from '../../../shared/feedback.ts'
import { type Bound, Button, CheckboxGroup, Input, Markdown, RadioGroup, Select, Textarea } from '../../ui/index.ts'

export const promise = (anonymous: boolean): string => (anonymous ? 'Answers are anonymous. Nobody sees who wrote them.' : 'Your name is recorded and shown with your answers.')

/** Instead of answers, for an assistant who may not read them. */
export const closedText = 'With separate groups, only teachers can read anonymous answers.'

export const Facts = ({ facts }: { facts: Record<string, number> }) => (
  <dl className="flex flex-wrap gap-x-10 gap-y-2">
    {Object.entries(facts).map(([name, value]) => (
      <div key={name}>
        <dt className="text-sm text-muted">{name}</dt>
        <dd className="text-xl/6 font-bold">{value}</dd>
      </div>
    ))}
  </dl>
)

export const Export = ({ activityId }: { activityId: number }) => (
  <Button icon="arrow-down-tray" download href={`/activities/${activityId}/feedback/export`}>
    Export to CSV
  </Button>
)

/** One question, text or page break as people see it. Without a field it is only there to look at. */
export function Question({ item, number, field }: { item: Item & { says: string }; number?: number; field?: Bound<Given> }) {
  const prompt = useId()
  if (item.type === 'page_break') {
    return (
      <p className="flex items-center gap-3 text-sm text-muted">
        <span className="h-px flex-1 bg-line" />
        Page break
        <span className="h-px flex-1 bg-line" />
      </p>
    )
  }
  if (!isAsked(item.type)) {
    return (
      <div>
        {item.prompt && <Markdown text={item.prompt} />}
        {item.says && <p className="wrap-anywhere text-subtle">{item.says}</p>}
      </div>
    )
  }
  return (
    <fieldset aria-labelledby={prompt} className="min-w-0">
      <div className="mb-2 flex gap-2 font-medium">
        {number && <span>{number}.</span>}
        <Markdown id={prompt} text={item.prompt} className="min-w-0" />
        {item.is_required && <span className="required-mark mt-1 shrink-0" aria-hidden="true" />}
      </div>
      <AnswerField item={item} field={field} />
    </fieldset>
  )
}

function AnswerField({ item, field }: { item: Item; field?: Bound<Given> }) {
  const { type, style, min, max } = item
  const text = { label: 'Your answer', hideLabel: true, required: item.is_required, disabled: !field, ...field }

  if (type === 'choice' || type === 'rated') {
    const options = item.choices.map((choice) => ({ value: choice.id, label: choiceText(choice) }))
    if (style === 'dropdown') return <Select {...text} empty="Choose..." options={options} selectClass="max-w-md" />
    if (style === 'checkbox') return <CheckboxGroup {...text} value={[field?.value ?? []].flat()} options={options} inline={item.horizontal} />
    // A radio button cannot be cleared again, so there is one for no answer.
    const none = item.is_required ? [] : [{ value: '', label: 'Not selected' }]
    return <RadioGroup {...text} value={field?.value ?? ''} options={[...none, ...options]} inline={item.horizontal} />
  }
  if (type === 'long_text') return <Textarea {...text} rows={5} maxLength={longestText} />
  if (type === 'short_text') return <Input {...text} maxLength={item.max_length} />
  const limits = min !== null && max !== null ? `From ${min} to ${max}` : min !== null ? `${min} or more` : max !== null ? `${max} or less` : undefined
  return <Input {...text} inputMode="decimal" autoComplete="off" inputClass="max-w-40" description={limits} />
}
