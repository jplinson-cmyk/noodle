import {
  blankRestriction,
  type completionStates,
  eachHasAnEye,
  maxRestrictionDepth,
  noRestrictions,
  operatorLabels,
  profileFieldLabels,
  type Restriction,
  type RestrictionSet,
} from '../../../shared/course.ts'
import { forInput } from '../../../shared/time.ts'
import type { Answer } from '../../app/api.ts'
import { useClock } from '../../app/start.ts'
import { type BoundForm, Button, cx, ErrorText, Help, Icon, Input, Modal, ModalButtons, ModalClose, Select } from '../../ui/index.ts'

type Choices = NonNullable<Answer['content']['sectionForm']['restrictions']>

const states: Record<(typeof completionStates)[number], string> = {
  complete: 'must be marked complete',
  incomplete: 'must not be marked complete',
  passed: 'must be complete with pass grade',
  failed: 'must be complete with fail grade',
}
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
const named = (list: { id: number; name: string }[]) => list.map(({ id, name }) => ({ value: id, label: name }))

/**
 * The editor of "Restrict access", for an activity and for a section: one set of conditions, with sets inside it.
 * form: the part of the form that holds the set. problem: what is wrong with the set as a whole.
 */
export function Restrictions({ form, choices, problem, depth = 0 }: { form: BoundForm; choices: Choices; problem?: string; depth?: number }) {
  const { zone } = useClock()
  const set = { ...noRestrictions, ...form.values } as RestrictionSet
  const { conditions } = set
  const each = depth === 0 && eachHasAnEye(set)
  const add = (type: Restriction['type']) => form.set('conditions', [...conditions, blankRestriction(type, forInput(new Date(), zone).slice(0, 10))])

  return (
    <div data-stacked data-invalid={problem ? '' : undefined} className="min-w-0 space-y-3">
      {conditions.length === 0 ? (
        <p className="text-muted">{depth === 0 ? 'No restrictions. Everyone in the course can open this.' : 'This set is empty.'}</p>
      ) : (
        <>
          {/* biome-ignore lint/a11y/useSemanticElements: one sentence with choices in it */}
          <div role="group" aria-label="How the restrictions count" className="flex flex-wrap items-center gap-2">
            {depth === 0 && !each && <Eye value={set.show} onChange={(show) => form.set('show', show)} />}
            <span>Student</span>
            <Select
              label="Must or must not"
              hideLabel
              size="sm"
              options={{ true: 'must', false: 'must not' }}
              value={String(set.must)}
              onChange={(must) => form.set('must', must === 'true')}
            />
            <span>match</span>
            {conditions.length > 1 && <Select label="All or any" hideLabel size="sm" options={{ all: 'all', any: 'any' }} {...form.field('match')} />}
            <span>{conditions.length > 1 ? 'of the following' : 'the following'}</span>
          </div>
          <ul className="space-y-2">
            {conditions.map((condition, index) => {
              const at = `conditions.${index}`
              const label = choices.types.find(({ type }) => type === condition.type)?.label ?? 'Restriction'
              return (
                <li key={`${index} ${condition.type}`} className="flex items-start gap-2 rounded-md border border-line bg-surface p-3">
                  {each && <Eye value={condition.show} onChange={(show) => form.set(`${at}.show`, show)} />}
                  <fieldset className="min-w-0 flex-1">
                    <legend className="sr-only">{label}</legend>
                    {condition.type === 'set' ? (
                      <Restrictions form={form.part(at)} choices={choices} problem={form.errors[at]} depth={depth + 1} />
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium" aria-hidden="true">
                          {label}
                        </span>
                        <Fields type={condition.type} form={form.part(at)} choices={choices} />
                      </div>
                    )}
                  </fieldset>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="x-mark"
                    aria-label={`Delete restriction ${index + 1}: ${label}`}
                    onClick={() =>
                      form.set(
                        'conditions',
                        conditions.filter((_, other) => other !== index),
                      )
                    }
                  />
                </li>
              )
            })}
          </ul>
        </>
      )}
      <ErrorText>{problem ?? form.errors.conditions}</ErrorText>

      <Modal
        title="Add restriction..."
        trigger={
          <Button size="sm" icon="plus">
            Add restriction...
          </Button>
        }
      >
        {(close) => (
          <>
            <ul className="space-y-2">
              {choices.types
                .filter(({ type }) => type !== 'set' || depth < maxRestrictionDepth)
                .map(({ type, label, help }) => (
                  <li key={type} className="grid items-center gap-x-4 gap-y-1 sm:grid-cols-[12rem_1fr]">
                    <Button
                      onClick={() => {
                        add(type)
                        close()
                      }}
                    >
                      {label}
                    </Button>
                    <span className="text-sm text-muted">{help}</span>
                  </li>
                ))}
            </ul>
            <ModalButtons>
              <ModalClose>
                <Button>Cancel</Button>
              </ModalClose>
            </ModalButtons>
          </>
        )}
      </Modal>
    </div>
  )
}

/** Open: students who do not meet this see the title and why. Closed: they see nothing. */
function Eye({ value, onChange }: { value: boolean; onChange: (show: boolean) => void }) {
  return (
    <label
      title="Show or hide this from students who do not meet the restriction"
      className="relative inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-sm has-focus-visible:outline-2 has-focus-visible:outline-accent"
    >
      <input type="checkbox" className="sr-only" checked={value} onChange={(event) => onChange(event.target.checked)} />
      <span className="sr-only">Shown, with the reason, to students who do not meet this</span>
      <Icon name={value ? 'eye' : 'eye-slash'} size={20} className={cx(!value && 'text-muted')} />
    </label>
  )
}

function Fields({ type, form, choices }: { type: Exclude<Restriction['type'], 'set'>; form: BoundForm; choices: Choices }) {
  const field = (name: string, label: string) => ({ ...form.field(name), label, hideLabel: true, size: 'sm' as const, className: 'max-w-full' })
  if (type === 'completion') {
    return (
      <>
        <Select empty="Choose..." {...field('activity_id', 'Activity')}>
          {choices.activities.map(({ section, activities }) => (
            <optgroup key={`${section} ${activities[0]?.id}`} label={section}>
              {activities.map(({ id, title }) => (
                <option key={id} value={id}>
                  {title}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
        <Select options={states} {...field('state', 'State')} />
        <Help label="Help with activity completion">
          Pass grade and fail grade only work when that activity has a pass mark in the gradebook. Without one, nobody has passed or failed.
        </Help>
      </>
    )
  }
  if (type === 'date') {
    return (
      <>
        <Select options={{ from: 'from', until: 'until' }} {...field('direction', 'From or until')} />
        <Input type="datetime-local" max="9999-12-31T23:59" {...field('at', 'Date and time')} />
      </>
    )
  }
  if (type === 'grade') {
    const limit = { type: 'number', min: 0, max: 100, step: 'any', inputClass: 'w-24' }
    return (
      <>
        <Select empty="Choose..." options={[{ value: 'total', label: 'Course total' }, ...named(choices.items)]} {...field('item', 'Grade item')} />
        <span className="flex items-center gap-2">
          <span aria-hidden="true">must be at least</span>
          <Input {...limit} {...field('min', 'must be at least')} />%
        </span>
        <span className="flex items-center gap-2">
          <span aria-hidden="true">and under</span>
          <Input {...limit} {...field('max', 'and under')} />%
        </span>
        <Help label="Help with grade limits">Leave a box empty for no limit. With both empty, any mark is enough. Only released marks count.</Help>
      </>
    )
  }
  if (type === 'group') return <Select empty="(Any group)" options={named(choices.groups)} {...field('group_id', 'Group')} />
  if (type === 'grouping') return <Select empty="Choose..." options={named(choices.groupings)} {...field('grouping_id', 'Grouping')} />
  const profile = Object.entries(profileFieldLabels).map(([value, label]) => ({ value, label: capital(label) }))
  return (
    <>
      <Select options={profile} {...field('field', 'Profile field')} />
      <Select options={operatorLabels} {...field('operator', 'How to compare')} />
      <Input maxLength={200} {...field('value', 'Value')} />
    </>
  )
}
