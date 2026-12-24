import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { counted, importInput, questionFiles } from '../../../shared/questions-pages.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Alert, Button, Checkbox, FileField, Form, FormSection, RadioGroup, Select, Submit, useForm } from '../../ui/index.ts'
import { BankPage, categoryOptions } from './parts.tsx'

const formats = [
  { value: 'aiken', label: 'Aiken', description: 'Plain text with simple multiple choice questions.' },
  { value: 'gift', label: 'GIFT', description: 'Plain text with most types of question.' },
  { value: 'xml', label: 'Moodle XML', description: 'Questions exported from Moodle or Noodle, with feedback, hints and tags. Pictures are left out.' },
]
const whatToDo = [
  { value: 'true', label: 'import nothing' },
  { value: 'false', label: 'leave it out and import the rest' },
]

export default function Import() {
  const courseId = useNumber('course')
  const categories = useQuery(trpc.questions.categories.queryOptions({ courseId }))
  return (
    <BankPage query={categories} title="Import questions" crumbs={[{ label: 'Import' }]}>
      {(categories) => <ImportForm courseId={courseId} categories={categories} />}
    </BankPage>
  )
}

function ImportForm({ courseId, categories }: { courseId: number; categories: Answer['questions']['categories'] }) {
  const [result, setResult] = useState<Answer['questions']['import'] | null>(null)
  const form = useForm(importInput, trpc.questions.import.mutationOptions(), {
    values: { format: 'gift', category_id: categories[0]?.id ?? 0, file_categories: false, match_grades: 'error', stop_on_error: true, file: null },
    input: (values) => ({ courseId, ...values }),
    done: setResult,
  })
  if (result) {
    const again = () => {
      setResult(null)
      form.set('file', null)
    }
    return <Result result={result} bank={`/courses/${courseId}/questions?category=${form.values.category_id}`} again={again} />
  }
  return (
    <Form form={form} className="">
      <FormSection title="File format" open>
        <RadioGroup label="File format" options={formats} {...form.field('format')} />
      </FormSection>
      <FormSection title="General" open>
        <Select label="Import into category" options={categoryOptions(categories)} {...form.field('category_id')} />
        <Checkbox label="Use the categories in the file, inside this one" {...form.field('file_categories')} />
        <Select label="A grade that is not in the list" options={{ error: 'is an error', nearest: 'becomes the nearest one in the list' }} {...form.field('match_grades')} />
        <Select
          label="When a question has an error"
          options={whatToDo}
          value={String(form.values.stop_on_error)}
          onChange={(stop: string) => form.set('stop_on_error', stop === 'true')}
        />
      </FormSection>
      <FormSection title="Import questions from file" open>
        <FileField label="File" required accept={questionFiles.map((ending) => `.${ending}`).join(',')} {...form.field('file')} />
      </FormSection>
      <Submit className="mt-6">Import</Submit>
    </Form>
  )
}

const mostProblems = 50

function Result({ result: { names, problems }, bank, again }: { result: Answer['questions']['import']; bank: string; again: () => void }) {
  const top = useRef<HTMLDivElement>(null)
  useEffect(() => top.current?.focus(), [])
  return (
    <div ref={top} tabIndex={-1} className="space-y-4 outline-none">
      {problems.length > 0 && (
        <Alert tone={names.length ? 'warning' : 'danger'} role="alert">
          <p className="font-semibold">{names.length ? 'Some questions were left out:' : 'Nothing was imported:'}</p>
          <ul className="mt-2 list-disc ps-5">
            {problems.slice(0, mostProblems).map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
          {problems.length > mostProblems && <p className="mt-2">And {problems.length - mostProblems} more.</p>}
        </Alert>
      )}
      {names.length > 0 && (
        <>
          <Alert tone="success">{counted(names.length, ':count question imported.', ':count questions imported.')}</Alert>
          <ol className="list-decimal space-y-1 ps-6">
            {names.map((name, index) => (
              <li key={index} className="wrap-anywhere">
                {name}
              </li>
            ))}
          </ol>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {names.length > 0 && (
          <Button variant="primary" to={bank}>
            Continue
          </Button>
        )}
        <Button onClick={again}>{names.length ? 'Import another file' : 'Try again'}</Button>
      </div>
    </div>
  )
}
