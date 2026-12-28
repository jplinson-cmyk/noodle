import { useMutation, useQuery } from '@tanstack/react-query'
import { markForm } from '../../../shared/gradebook.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Alert, Button, Checkbox, DateTimeField, FieldGroup, Form, Input, Load, MarkdownField, ModalButtons, Select, Submit, Time, toast, useForm } from '../../ui/index.ts'
import type { CellId } from './cell.tsx'
import { once, rangeWords, wordOptions } from './parts.tsx'

type Props = { courseId: number; cell: CellId; close: () => void }

/** Everything about one mark: the mark, the feedback, and leaving out, hiding and locking. */
export function MarkDetails(props: Props) {
  const mark = useQuery(trpc.gradebook.details.queryOptions({ courseId: props.courseId, ...props.cell }, once))
  return <Load query={mark}>{(mark) => <MarkForm {...props} mark={mark} />}</Load>
}

function MarkForm({ courseId, cell, close, mark }: Props & { mark: Answer['gradebook']['details'] }) {
  const { item, student, given, isOverridden, back } = mark
  const form = useForm(markForm, trpc.gradebook.saveDetails.mutationOptions(), {
    values: mark.form,
    input: (values) => ({ courseId, ...cell, ...values, shown: mark.form }),
    saved: 'Mark saved.',
    done: close,
  })
  const reset = useMutation(
    trpc.gradebook.useActivityMark.mutationOptions({
      ...told,
      onSuccess: () => {
        toast('Mark saved.', 'success')
        close()
      },
    }),
  )
  return (
    <Form form={form}>
      <div className="text-sm text-muted">
        <p className="font-medium text-ink">{student}</p>
        {given && (
          <p className="mt-1">
            {given.by === null ? 'Mark set automatically' : `Mark set by ${given.by}`}, <Time value={given.at} />
          </p>
        )}
      </div>
      {item.isLocked ? (
        <Alert tone="warning">This item is locked. Unlock it in the column menu to change its grades.</Alert>
      ) : (
        isOverridden && <Alert tone="warning">This grade was typed here, so the activity cannot change it.</Alert>
      )}
      {item.type === 'scale' ? (
        <Select label="Grade" disabled={item.isLocked} options={[{ value: '', label: 'No grade' }, ...wordOptions(item.words)]} {...form.field('points')} />
      ) : (
        item.type === 'value' && (
          <Input
            label={rangeWords(item, 'Mark out of', 'Mark from')}
            inputMode="decimal"
            autoComplete="off"
            inputClass="max-w-40"
            maxLength={100}
            disabled={item.isLocked}
            description="Leave empty for no mark."
            {...form.field('points')}
          />
        )
      )}
      <MarkdownField label="Feedback" rows={5} maxLength={20_000} {...form.field('feedback')} />
      <FieldGroup label="Options">
        <Checkbox label="Excluded: leave this grade out of the totals" {...form.field('excluded')} />
        <Checkbox label="Hidden: this student cannot see it" {...form.field('is_hidden')} />
        {form.values.is_hidden && <DateTimeField label="Hidden until" description="Optional. Leave empty to keep it hidden." {...form.field('hidden_until')} />}
        <Checkbox label="Locked: nobody can change it" {...form.field('locked')} />
      </FieldGroup>
      <ModalButtons>
        {back && (
          <Button busy={reset.isPending} onClick={() => reset.mutate({ courseId, ...cell })}>
            {back === 'quiz' ? 'Use quiz score' : 'Clear the override'}
          </Button>
        )}
        <Submit>Save mark</Submit>
      </ModalButtons>
    </Form>
  )
}
