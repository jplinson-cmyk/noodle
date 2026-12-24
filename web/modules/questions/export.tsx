import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { counted, exportInput } from '../../../shared/questions-pages.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Alert, Checkbox, Form, FormSection, RadioGroup, Select, Submit, useForm } from '../../ui/index.ts'
import { BankPage, categoryOptions } from './parts.tsx'

const formats = [
  { value: 'xml', label: 'Moodle XML', description: 'Keeps feedback, hints and tags. Calculated questions are left out.' },
  { value: 'gift', label: 'GIFT', description: 'Plain text. Only the common types.' },
  { value: 'aiken', label: 'Aiken', description: 'Plain text. Only multiple choice with one answer.' },
]

export default function Export() {
  const courseId = useNumber('course')
  const categories = useQuery(trpc.questions.categories.queryOptions({ courseId }))
  return (
    <BankPage query={categories} title="Export questions" crumbs={[{ label: 'Export' }]}>
      {(categories) => <ExportForm courseId={courseId} categories={categories} />}
    </BankPage>
  )
}

function save(name: string, text: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
  link.download = name
  link.click()
  // Not at once: the browser may still be reading it.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

function ExportForm({ courseId, categories }: { courseId: number; categories: Answer['questions']['categories'] }) {
  const [said, setSaid] = useState('')
  const form = useForm(exportInput, trpc.questions.export.mutationOptions(), {
    values: { format: 'xml', category_id: categories[0]?.id ?? 0, subcategories: true, write_categories: true },
    input: (values) => ({ courseId, ...values }),
    done({ name, text, count, left_out }) {
      if (count > 0) save(name, text)
      const leftOut = counted(
        left_out,
        ' :count question was left out, because this format has no such type.',
        ' :count questions were left out, because this format has no such type.',
      )
      setSaid((count === 0 ? 'No questions to export here.' : counted(count, ':count question exported.', ':count questions exported.')) + (left_out > 0 ? leftOut : ''))
    },
  })
  return (
    <Form form={form} className="">
      <FormSection title="File format" open>
        <RadioGroup label="File format" options={formats} {...form.field('format')} />
      </FormSection>
      <FormSection title="General" open>
        <Select label="Export category" options={categoryOptions(categories)} {...form.field('category_id')} />
        <Checkbox label="Include subcategories" {...form.field('subcategories')} />
        <Checkbox label="Write the categories to the file" {...form.field('write_categories')} />
      </FormSection>
      <Submit className="mt-6">Export questions to file</Submit>
      {/* Beside the button, where the eyes are. */}
      {said && <Alert className="mt-4">{said}</Alert>}
    </Form>
  )
}
