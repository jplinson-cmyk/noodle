import { useQuery } from '@tanstack/react-query'
import { evenGrades, formSchema, mistakesIn, mostCriteria, mostLevels, type Strategy, strategyLabels } from '../../../shared/workshop.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Alert, Button, Card, ErrorText, Form, Input, Submit, Textarea, useForm } from '../../ui/index.ts'
import { useNumber, WorkshopPage } from './parts.tsx'

const explained: Record<Strategy, string> = {
  accumulative: 'For each aspect, the assessor gives a grade and can add a comment.',
  comments: 'For each aspect, the assessor writes a comment. Assessed work always gets the full grade.',
  errors: 'For each statement, the assessor says yes or no. How often it is no decides the grade.',
  rubric: 'For each criterion, the assessor picks the level that fits best.',
}

type Level = { definition: string; points: number | null }
/** Holds the fields of every strategy. What this one does not use, the server leaves out. */
type Row = { description: string; max_points: number | null; weight: number | null; no_label: string; yes_label: string; levels: Level[] }
const blankRow = (): Row => ({ description: '', max_points: 10, weight: 1, no_label: '', yes_label: '', levels: [0, 1, 2, 3].map((points) => ({ definition: '', points })) })

/** The form people fill in when they assess. It locks as soon as someone has used it. */
export default function AssessmentFormPage() {
  const activityId = useNumber('activity')
  const form = useQuery(trpc.workshop.form.queryOptions({ activityId }))
  return (
    <WorkshopPage activityId={activityId} query={form} here={() => 'Assessment form'} tabTitle={(here, title) => `${here}: ${title}`}>
      {(form) => (
        <div className="space-y-4">
          <h2 className="text-xl font-bold text-ink">{strategyLabels[form.strategy]}</h2>
          <p className="text-muted">{explained[form.strategy]}</p>
          {form.inUse && <Alert tone="warning">Someone has already assessed with this form, so it can no longer change.</Alert>}
          <Editor key={form.strategy} activityId={activityId} saved={form} />
        </div>
      )}
    </WorkshopPage>
  )
}

function Editor({ activityId, saved: { strategy, inUse, rows: old, error_grades } }: { activityId: number; saved: Answer['workshop']['form'] }) {
  const even = evenGrades(error_grades.length)
  const form = useForm(formSchema, trpc.workshop.saveForm.mutationOptions(), {
    values: {
      strategy,
      rows: old.length > 0 ? old : [blankRow(), blankRow(), blankRow()],
      // Only what somebody typed, by its place. The rest stays evenly spread while the criteria change.
      error_grades: error_grades.every((grade, index) => grade === even[index]) ? {} : { ...error_grades },
    } as never,
    input: (form) => ({ activityId, form }),
    saved: 'Assessment form saved.',
  })
  const rows = form.values.rows as unknown as Row[]
  const typed = (form.values as { error_grades: Record<number, number | null> }).error_grades
  const setRows = (next: Row[]) => form.set('rows', next as never)
  const grades = (rows: Row[]) => evenGrades(mistakesIn(rows)).map((grade, index) => (typed[index] === undefined ? grade : typed[index]))

  const save = () => {
    // A criterion nobody wrote anything in was not meant to be there.
    const written = rows.filter((row) => row.description.trim())
    const kept = written.length > 0 ? written : [blankRow()]
    setRows(kept)
    return form.submit({ rows: kept, ...(strategy === 'errors' && { error_grades: grades(kept) }) } as never)
  }
  const move = (index: number, step: -1 | 1) => {
    const next = [...rows]
    const [row, other] = [rows[index], rows[index + step]]
    if (!row || !other) return
    next[index] = other
    next[index + step] = row
    setRows(next)
  }

  return (
    <Form form={{ ...form, submit: save }} className="space-y-4">
      <fieldset disabled={inUse} className="min-w-0 space-y-4">
        <legend className="sr-only">Assessment form</legend>
        <ErrorText>{form.errors.rows}</ErrorText>
        {rows.map((row, index) => (
          <Card key={index} className="space-y-4">
            <div className="flex items-center gap-1">
              <h3 className="flex-1 text-lg font-bold text-ink">Criterion {index + 1}</h3>
              {!inUse && (
                <>
                  <Button size="sm" variant="ghost" icon="arrow-up" disabled={index === 0} aria-label={`Move criterion ${index + 1} up`} onClick={() => move(index, -1)} />
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="arrow-down"
                    disabled={index === rows.length - 1}
                    aria-label={`Move criterion ${index + 1} down`}
                    onClick={() => move(index, 1)}
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="trash"
                    confirm={`Remove criterion ${index + 1}?`}
                    aria-label={`Remove criterion ${index + 1}`}
                    onClick={() => setRows(rows.toSpliced(index, 1))}
                  />
                </>
              )}
            </div>
            <Textarea label="Description" rows={3} maxLength={10_000} {...form.field(`rows.${index}.description`)} />
            {strategy === 'accumulative' && (
              <div className="grid gap-4 sm:grid-cols-2">
                <Input type="number" min={0.01} step={0.01} label="Best possible grade" {...form.field(`rows.${index}.max_points`)} />
                <Input type="number" min={1} max={16} label="Weight" {...form.field(`rows.${index}.weight`)} />
              </div>
            )}
            {strategy === 'errors' && (
              <div className="grid gap-4 sm:grid-cols-3">
                <Input label="Word for the mistake" placeholder="No" maxLength={50} {...form.field(`rows.${index}.no_label`)} />
                <Input label="Word for success" placeholder="Yes" maxLength={50} {...form.field(`rows.${index}.yes_label`)} />
                <Input type="number" min={1} max={16} label="Weight" {...form.field(`rows.${index}.weight`)} />
              </div>
            )}
            {strategy === 'rubric' && (
              <fieldset className="min-w-0 space-y-3">
                <legend className="mb-2 font-semibold text-ink">Levels</legend>
                {row.levels.map((_, at) => (
                  <div key={at} className="flex flex-wrap items-start gap-3">
                    <Input type="number" min={0} step={0.01} className="w-24" label="Points" {...form.field(`rows.${index}.levels.${at}.points`)} />
                    <Textarea className="min-w-0 flex-1 basis-56" label={`Level ${at + 1}`} rows={2} maxLength={2000} {...form.field(`rows.${index}.levels.${at}.definition`)} />
                    {!inUse && (
                      <Button
                        size="sm"
                        variant="ghost"
                        icon="trash"
                        className="mt-7"
                        aria-label={`Remove level ${at + 1} of criterion ${index + 1}`}
                        onClick={() => form.set(`rows.${index}.levels`, row.levels.toSpliced(at, 1))}
                      />
                    )}
                  </div>
                ))}
                <ErrorText>{form.errors[`rows.${index}.levels`]}</ErrorText>
                {!inUse && row.levels.length < mostLevels && (
                  <Button size="sm" icon="plus" onClick={() => form.set(`rows.${index}.levels`, [...row.levels, { definition: '', points: row.levels.length }])}>
                    Add level
                  </Button>
                )}
              </fieldset>
            )}
          </Card>
        ))}

        {!inUse && rows.length < mostCriteria && (
          <Button icon="plus" onClick={() => setRows([...rows, blankRow()])}>
            Add criterion
          </Button>
        )}

        {strategy === 'errors' && mistakesIn(rows) > 0 && (
          <Card className="space-y-4">
            <h3 className="text-lg font-bold text-ink">Grade for each number of mistakes</h3>
            <p className="text-muted">No mistakes gives 100%. A statement with weight 2 counts as two mistakes.</p>
            <div className="grid gap-4 sm:grid-cols-3">
              {grades(rows).map((grade, index) => (
                <Input
                  key={index}
                  type="number"
                  min={0}
                  max={100}
                  step={0.01}
                  label={index === 0 ? '1 mistake (%)' : `${index + 1} mistakes (%)`}
                  {...form.field(`error_grades.${index}`)}
                  value={grade}
                />
              ))}
            </div>
          </Card>
        )}

        {!inUse && (
          <div className="flex flex-wrap gap-2">
            <Submit>Save changes</Submit>
            <Button to={`/activities/${activityId}`}>Back to the workshop</Button>
          </div>
        )}
      </fieldset>
    </Form>
  )
}
