import type { ReactNode } from 'react'
import { round } from '../../../shared/grades.ts'
import { isChoice, type QuestionType } from '../../../shared/questions.ts'
import {
  attachmentCounts,
  emptyRows,
  emptyWildcard,
  grades,
  mostOf,
  mostRows,
  penalties,
  type QuestionForm,
  type RowList,
  wildcardsIn,
  wordGroups,
} from '../../../shared/questions-form.ts'
import { type BoundForm, Button, Checkbox, ErrorText, FormSection, Input, MarkdownField, Select, Textarea } from '../../ui/index.ts'

/** The fields of the question editor that belong to one type. form: the part "form" of it. */
type Props = { form: BoundForm }

const percent = (share: number) => (share === 0 ? 'None' : `${round(share, 5)}%`)
const yesNo = (form: BoundForm, name: string, [no, yes]: [string, string]) => ({
  options: { false: no, true: yes },
  error: form.errors[name],
  value: String(form.values[name]),
  onChange: (value: string) => form.set(name, value === 'true'),
})

/** What stands under "General". */
export function TypeFields({ form }: Props) {
  const type: QuestionType = form.values.type
  if (isChoice(type)) {
    return (
      <>
        <Select label="One or multiple answers?" options={{ single_choice: 'One answer only', multiple_choice: 'Multiple answers allowed' }} {...form.field('type')} />
        {type === 'multiple_choice' && <Checkbox label="All or nothing: the mark counts only when every right choice and no other is ticked" {...form.field('all_or_nothing')} />}
        <Checkbox label="Shuffle the choices" description="Works only when the quiz also shuffles within questions." {...form.field('shuffle')} />
        <Select
          label="Number the choices?"
          options={[
            { value: 'abc', label: 'a., b., c.' },
            { value: 'ABCD', label: 'A., B., C.' },
            { value: '123', label: '1., 2., 3.' },
            { value: 'none', label: 'No numbering' },
          ]}
          {...form.field('numbering')}
        />
        <Checkbox label="Show standard instructions, such as Choose one." {...form.field('instructions')} />
      </>
    )
  }
  switch (type) {
    case 'matching':
      return <Checkbox label="Shuffle the items" description="Works only when the quiz also shuffles within questions." {...form.field('shuffle')} />
    case 'short_answer':
      return <Select label="Case sensitivity" {...yesNo(form, 'case_sensitive', ['No, capitals do not matter', 'Yes, capitals must match'])} />
    case 'true_false':
      return (
        <>
          <Select label="Right answer" options={{ true: 'True', false: 'False' }} {...form.field('right')} />
          <Textarea label="Feedback for the answer True" rows={2} {...form.field('feedback_true')} />
          <Textarea label="Feedback for the answer False" rows={2} {...form.field('feedback_false')} />
        </>
      )
    default:
      return null
  }
}

/** The parts of the form after "General". */
export function TypeSections({ form }: Props) {
  const { type } = form.values as QuestionForm
  const inParts = 'combined' in form.values
  return (
    <>
      {isChoice(type) && <Choices form={form} />}
      {(type === 'short_answer' || type === 'numeric' || type === 'calculated') && <Answers form={form} />}
      {type === 'numeric' && <Units form={form} />}
      {type === 'calculated' && <Wildcards form={form} />}
      {type === 'essay' && <Essay form={form} />}
      {type === 'matching' && <Pairs form={form} />}
      {type === 'gap_select' && <Words form={form} />}
      {type === 'ordering' && <Items form={form} />}
      {inParts && (
        <FormSection title="Combined feedback">
          <Textarea label="For any right answer" rows={2} {...form.field('combined.correct')} />
          <Textarea label="For any partly right answer" rows={2} {...form.field('combined.partial')} />
          <Textarea label="For any wrong answer" rows={2} {...form.field('combined.incorrect')} />
          <Checkbox label="Show how many parts are right when the answer is partly right" {...form.field('show_count')} />
        </FormSection>
      )}
      {'penalty' in form.values && (
        <FormSection title="Multiple tries">
          <About>Used by quizzes that let students try a question again.</About>
          <Select
            label="Penalty for each wrong try"
            options={[...new Set([...penalties, Number(form.values.penalty)])].map((share) => ({ value: share, label: percent(share) }))}
            {...form.field('penalty')}
          />
          <Rows form={form} list="hints" count={1} more="Add hint">
            {(row, number, id) => (
              <Box label={`Hint ${number}`}>
                <Textarea id={id} label={`Hint ${number}`} rows={2} {...row.field('text')} />
                {(inParts || type === 'cloze') && (
                  <>
                    <Checkbox label="Clear wrong parts of the answer" {...row.field('clear')} />
                    <Checkbox label="Show the number of right parts" {...row.field('count')} />
                  </>
                )}
              </Box>
            )}
          </Rows>
        </FormSection>
      )}
    </>
  )
}

const About = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted">{children}</p>

/** Fields that belong together. Inside it every label stands above its field. */
const Box = ({ label, className = 'grid gap-3', children }: { label: string; className?: string; children: ReactNode }) => (
  <fieldset data-stacked aria-label={label} className={`${className} rounded-md border border-line bg-sunk p-3`}>
    {children}
  </fieldset>
)

/** A list of rows and the button for more of them. children gets one row, its number, and the id for its first field. */
function Rows({
  form,
  list,
  count = 3,
  more,
  children,
}: Props & { list: RowList; count?: number; more: string; children: (row: BoundForm, number: number, id: string) => ReactNode }) {
  const rows: unknown[] = form.values[list]
  const left = mostOf(list) - rows.length
  const idOf = (index: number) => `${list}-${index}`
  return (
    <>
      <ErrorText>{form.errors[list]}</ErrorText>
      {rows.map((_, index) => (
        <div key={idOf(index)}>{children(form.part(`${list}.${index}`), index + 1, idOf(index))}</div>
      ))}
      <div>
        <Button
          icon="plus"
          disabled={left <= 0}
          onClick={() => {
            form.set(list, [...rows, ...emptyRows(list, Math.min(count, left))])
            setTimeout(() => document.getElementById(idOf(rows.length))?.focus())
          }}
        >
          {more}
        </Button>
      </div>
    </>
  )
}

/** What an answer is worth, and what the student is told. */
const GradeAndFeedback = ({ row }: { row: BoundForm }) => (
  <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
    <Select label="Grade" options={grades.map((share) => ({ value: share, label: percent(share) }))} {...row.field('fraction')} />
    <Textarea label="Feedback" rows={1} {...row.field('feedback')} />
  </div>
)

const Choices = ({ form }: Props) => (
  <FormSection title="Answers" open>
    <About>{form.values.type === 'multiple_choice' ? 'Grades above zero must add up to 100%.' : 'One choice must be worth 100%.'} Empty choices are left out.</About>
    <Rows form={form} list="choices" more="Blanks for 3 more choices">
      {(row, number, id) => (
        <Box label={`Choice ${number}`}>
          <Textarea id={id} label={`Choice ${number}`} rows={1} {...row.field('text')} />
          <GradeAndFeedback row={row} />
        </Box>
      )}
    </Rows>
  </FormSection>
)

const aboutAnswers: Record<string, string> = {
  short_answer: 'The first answer that fits counts. Use * for any text, such as *Paris*. Empty answers are left out.',
  numeric: 'The first answer that fits counts. Error is how far off a number may be. Empty answers are left out.',
  calculated: 'Write the answer as a formula, such as {a} * {b} + 2. You can use + - * / ^ ( ) and functions such as sqrt, sin, round and pi().',
}

function Answers({ form }: Props) {
  const type: string = form.values.type
  return (
    <FormSection title="Answers" open>
      <About>{aboutAnswers[type]}</About>
      <Rows form={form} list="answers" more="Blanks for 3 more answers">
        {(row, number, id) => (
          <Box label={`Answer ${number}`}>
            <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
              <Input id={id} label={`${type === 'calculated' ? 'Formula' : 'Answer'} ${number}`} maxLength={255} {...row.field('text')} />
              {type !== 'short_answer' && <Input type="number" min={0} step="any" label="Error (+/-)" {...row.field('tolerance')} />}
            </div>
            <GradeAndFeedback row={row} />
          </Box>
        )}
      </Rows>
    </FormSection>
  )
}

const Units = ({ form }: Props) => (
  <FormSection title="Unit handling">
    <Select
      label="Unit handling"
      options={{
        none: 'Units are not used. Only the number counts.',
        optional: 'Units are optional. If one is given, the number is converted.',
        required: 'The unit must be given, and it counts.',
      }}
      {...form.field('unit_mode')}
    />
    {form.values.unit_mode !== 'none' && (
      <>
        <Input
          type="number"
          min={0}
          max={1}
          step="any"
          inputClass="max-w-32"
          label="Penalty for a wrong unit"
          description="A share of the mark, from 0 to 1."
          {...form.field('unit_penalty')}
        />
        <Select label="Students give the unit" options={{ text: 'in the same box as the number', select: 'from a menu' }} {...form.field('unit_input')} />
        <About>The multiplier turns the answers above into this unit. With m at 1, cm is 100.</About>
        <Rows form={form} list="units" count={2} more="Blanks for 2 more units">
          {(row, number, id) => (
            <Box label={`Unit ${number}`} className="grid gap-3 sm:grid-cols-2">
              <Input id={id} label={`Unit ${number}`} maxLength={30} {...row.field('name')} />
              <Input type="number" step="any" label="Multiplier" {...row.field('multiplier')} />
            </Box>
          )}
        </Rows>
      </>
    )}
  </FormSection>
)

type Wildcard = ReturnType<typeof emptyWildcard>

function Wildcards({ form }: Props) {
  const rows: Wildcard[] = form.values.wildcards
  /** Gives every {name} in the text and the formulas a row for its numbers. */
  const find = () => {
    const names = wildcardsIn(form.values.text, ...form.values.answers.map((answer: { text: string }) => answer.text))
    form.set(
      'wildcards',
      names.slice(0, mostRows).map((name) => rows.find((row) => row.name === name) ?? emptyWildcard(name)),
    )
  }
  return (
    <FormSection title="Changing numbers" open>
      <div>
        <Button icon="magnifying-glass" onClick={find}>
          Find the numbers in the text and formulas
        </Button>
      </div>
      <ErrorText>{form.errors.wildcards}</ErrorText>
      {rows.map(({ name }, index) => {
        const row = form.part(`wildcards.${index}`)
        return (
          <Box key={name} label={name} className="grid gap-3 sm:grid-cols-3">
            <Input type="number" step="any" label={`{${name}}, lowest`} {...row.field('min')} />
            <Input type="number" step="any" label="Highest" {...row.field('max')} />
            <Input type="number" min={0} max={4} label="Decimal places" {...row.field('decimals')} />
          </Box>
        )
      })}
      <Input type="number" min={0} max={8} inputClass="max-w-32" label="Decimal places of the right answer" {...form.field('decimals')} />
    </FormSection>
  )
}

const mostFiles = attachmentCounts.map((count) => ({ value: count, label: count === 0 ? 'No' : count < 0 ? 'Unlimited' : String(count) }))
const needed = [0, 1, 2, 3].map((count) => ({ value: count, label: count === 0 ? 'Attachments are optional' : String(count) }))

function Essay({ form }: Props) {
  // An imported question can have a size of its own.
  const lines = [...new Set([5, 10, 15, 20, 25, 30, 35, 40, Number(form.values.lines)])].sort((a, b) => a - b)
  return (
    <>
      <FormSection title="Response options" open>
        <Select
          label="Response format"
          options={{
            editor: 'Text editor',
            editor_files: 'Text editor with files in the text',
            plain: 'Plain text',
            monospaced: 'Plain text, all letters the same width',
            none: 'No online text, only files',
          }}
          {...form.field('format')}
        />
        <Select label="Require text" {...yesNo(form, 'required', ['Text is optional', 'The student must write something'])} />
        <Select label="Input box size" options={lines.map((count) => ({ value: count, label: `${count} lines` }))} {...form.field('lines')} />
        <Select label="Allow attachments" options={mostFiles} {...form.field('attachments')} />
        <Select
          label="Require attachments"
          options={needed}
          description="Students see how many are needed. An answer with fewer still reaches the marker."
          {...form.field('attachments_required')}
        />
        <Input
          label="Accepted file types"
          maxLength={200}
          description="For example: pdf, docx, png. Leave it empty for every type this site takes."
          {...form.field('file_types')}
        />
        <Input
          type="number"
          min={1}
          max={1000}
          inputClass="max-w-32"
          label="Maximum file size in MB"
          description="Leave it empty for the limit of this site."
          {...form.field('max_file_mb')}
        />
      </FormSection>
      <FormSection title="Response template">
        <MarkdownField label="Response template" rows={4} maxLength={10_000} description="The box starts with this text." {...form.field('template')} />
      </FormSection>
      <FormSection title="Information for markers">
        <MarkdownField label="Information for markers" rows={4} maxLength={10_000} description="Only staff see it, while they mark." {...form.field('grader_info')} />
      </FormSection>
    </>
  )
}

const Pairs = ({ form }: Props) => (
  <FormSection title="Answers" open>
    <About>Write at least two items and three answers. An answer without an item is an extra wrong one.</About>
    <Rows form={form} list="pairs" more="Blanks for 3 more questions">
      {(row, number, id) => (
        <Box label={`Pair ${number}`} className="grid gap-3 sm:grid-cols-2">
          <Textarea id={id} label={`Question ${number}`} rows={1} {...row.field('stem')} />
          <Input label="Answer" maxLength={1000} {...row.field('answer')} />
        </Box>
      )}
    </Rows>
  </FormSection>
)

const Words = ({ form }: Props) => (
  <FormSection title="Choices" open>
    <About>Each gap offers the words of the same group as its right word, in a mixed order.</About>
    <Rows form={form} list="words" more="Blanks for 3 more words">
      {(row, number, id) => (
        <div data-stacked className="grid grid-cols-[minmax(0,1fr)_6rem] gap-3">
          <Input id={id} label={`Word [[${number}]]`} maxLength={1000} {...row.field('text')} />
          <Select label="Group" options={wordGroups.map((group) => ({ value: group, label: String(group) }))} {...row.field('group')} />
        </div>
      )}
    </Rows>
  </FormSection>
)

const Items = ({ form }: Props) => (
  <FormSection title="Items" open>
    <About>Write the items in the right order. Students get them mixed. Each item in its right place earns part of the mark.</About>
    <Rows form={form} list="items" more="Blanks for 3 more items">
      {(row, number, id) => <Input id={id} label={`Item ${number}`} maxLength={1000} {...row.field('text')} />}
    </Rows>
  </FormSection>
)
