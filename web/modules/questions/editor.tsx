import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { type QuestionType, questionTypes } from '../../../shared/questions.ts'
import { questionInput } from '../../../shared/questions-form.ts'
import { statusLabels } from '../../../shared/questions-pages.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Button, Form, FormSection, Icon, Input, MarkdownField, Select, Submit, toast, useForm } from '../../ui/index.ts'
import { BankPage, categoryOptions, once, TagOffers, useParam } from './parts.tsx'
import { TypeFields, TypeSections } from './type-fields.tsx'

/** Writes a new question (?type=...&category=...), or a new version of one. ?quiz= is the quiz to go back to, and ?page= where in it a new one goes. */
export default function Editor() {
  const courseId = useNumber('course')
  const questionId = useNumber('question')
  const isNew = useParams().question === undefined
  const [params] = useSearchParams()
  const at = { courseId, questionId: isNew ? null : questionId, quizId: useParam('quiz') }
  const editor = useQuery(trpc.questions.editor.queryOptions({ ...at, type: isNew ? params.get('type') : null, categoryId: useParam('category') }, once))
  const { quiz, version = null, values } = editor.data ?? {}
  const type = questionTypes[(values?.form.type ?? 'description') as QuestionType]
  const title = isNew ? 'New question' : 'Edit question'
  return (
    <BankPage
      query={editor}
      title={title}
      tabs={false}
      crumbs={[{ label: title }]}
      quiz={quiz}
      icon={
        <span className="flex size-12 items-center justify-center rounded-md bg-accent-soft text-accent-content">
          <Icon name={type.icon} />
        </span>
      }
      about={`${type.label}${version === null ? '' : `, version ${version}`}`}
    >
      {(data) => <QuestionForm at={at} data={data} refresh={async () => (await editor.refetch()).data} />}
    </BankPage>
  )
}

type Editor = Answer['questions']['editor']

function QuestionForm({
  at,
  data,
  refresh,
}: {
  at: { courseId: number; questionId: number | null; quizId: number | null }
  data: Editor
  refresh: () => Promise<Editor | undefined>
}) {
  const navigate = useNavigate()
  const page = useParam('page')
  const [staying, setStaying] = useState(false)
  const { courseId, questionId, quizId } = at
  const bank = `/courses/${courseId}/questions`
  const backTo = (category: number | null) => (quizId === null ? `${bank}?category=${category}` : `/activities/${quizId}/questions`)

  const form = useForm(questionInput, trpc.questions.save.mutationOptions(), { values: data.values, input: (values) => ({ ...at, page, ...values }) })
  const { form: question, tags } = form.values
  const save = async (stay: boolean) => {
    setStaying(stay)
    const saved = await form.submit()
    if (!saved) return false
    toast(saved.result.message, 'success')
    if (!stay) navigate(backTo(form.values.category_id))
    else if (questionId === null) navigate(`${bank}/${saved.result.id}/edit${quizId === null ? '' : `?quiz=${quizId}`}`, { replace: true })
    else form.reset((await refresh())?.values)
    return saved
  }

  const part = form.part('form')
  const textHelp: Partial<Record<QuestionType, string>> = {
    gap_select: 'Write [[1]] where the first word belongs, [[2]] for the second, and so on.',
    cloze:
      'Write a gap as {1:SHORTANSWER:=Paris}. Other types: NUMERICAL, MULTICHOICE, MULTIRESPONSE. Put = before a right answer, ~ between answers, # before feedback and %50% before an answer worth half.',
    calculated: 'Write numbers that change as {x}. Use letters, digits and _ in their names.',
  }
  return (
    <Form form={{ ...form, submit: () => save(false) }} className="">
      <FormSection title="General" open>
        <Select label="Category" options={categoryOptions(data.categories)} {...form.field('category_id')} />
        <Input label="Question name" required maxLength={255} description="Only staff see it. It helps you find the question again." {...part.field('name')} />
        <MarkdownField label="Question text" required rows={6} maxLength={50_000} description={textHelp[question.type as QuestionType]} {...part.field('text')} />
        {question.type !== 'description' && <Input type="number" min={0} step="any" label="Default mark" required inputClass="max-w-32" {...part.field('default_mark')} />}
        <Select label="Question status" options={statusLabels} description="A draft cannot be added to a quiz." {...form.field('status')} />
        <MarkdownField label="General feedback" rows={3} maxLength={10_000} description="Everyone gets it, whatever they answered." {...part.field('general_feedback')} />
        <Input label="ID number" maxLength={100} {...form.field('id_number')} />
        <TypeFields form={part} />
      </FormSection>
      <TypeSections form={part} />
      <FormSection title="Tags">
        <Input label="Tags" maxLength={1000} description="Separate tags with commas. Use them to find questions and to pick random ones." {...form.field('tags')} />
        <TagOffers all={data.allTags} value={tags} onChange={(tags) => form.set('tags', tags)} />
      </FormSection>
      <div className="mt-6 flex flex-wrap gap-2">
        <Submit busy={form.busy && !staying}>Save changes</Submit>
        <Button busy={form.busy && staying} disabled={form.busy} onClick={() => save(true)}>
          Save changes and continue editing
        </Button>
        <Button to={backTo(data.values.category_id)}>Cancel</Button>
      </div>
    </Form>
  )
}
