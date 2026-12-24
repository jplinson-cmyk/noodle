import { useQuery } from '@tanstack/react-query'
import { useRef } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import {
  type AnswerRow,
  isQuestion,
  isSignpost,
  jumps,
  newRow,
  type PageForm as Page,
  type PageType,
  pageForm,
  pageTypes,
  rowLimits,
  withoutEmpty,
} from '../../../shared/lesson.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, api, trpc } from '../../app/api.ts'
import { type BoundForm, Button, Card, Checkbox, ErrorText, Form, Input, MarkdownField, Select, Submit, Textarea, useForm } from '../../ui/index.ts'

// Asked once: news from the server must not write over what somebody is typing.
const once = { staleTime: 'static', gcTime: 0 } as const

/** Adds a page (?type=choice&after=12), or changes the one in the address. */
export default function PageForm() {
  const { page } = useParams()
  return page === undefined ? <NewPage /> : <ChangePage />
}

function NewPage() {
  const activityId = useNumber('activity')
  const [params] = useSearchParams()
  const after = params.get('after')
  const at = { activityId, after: after === null ? null : Number(after) || 0 }
  const empty = useQuery(trpc.lesson.newPage.queryOptions({ ...at, type: params.get('type') ?? 'content' }, once))
  return (
    <ActivityPage activityId={activityId} query={empty} heading={empty.data ? `Add page: ${pageTypes[empty.data.page.type]}` : null}>
      {(start) => <Editor activityId={activityId} start={start} saved="Page added." save={(page) => api.lesson.addPage.mutate({ ...at, page })} />}
    </ActivityPage>
  )
}

function ChangePage() {
  const at = { activityId: useNumber('activity'), pageId: useNumber('page') }
  const now = useQuery(trpc.lesson.page.queryOptions(at, once))
  return (
    <ActivityPage activityId={at.activityId} query={now} heading={now.data ? `Edit page: ${pageTypes[now.data.page.type]}` : null}>
      {(start) => <Editor activityId={at.activityId} start={start} saved="Page saved." save={(page) => api.lesson.changePage.mutate({ ...at, page })} />}
    </ActivityPage>
  )
}

const signs: Partial<Record<PageType, string>> = {
  cluster: 'Starts a group of questions. Students get one of them at random. Put an End of cluster after the last question.',
  end_of_cluster: 'Closes a group of questions.',
  end_of_branch: 'Closes a branch. Students never see this page; they go where it leads.',
}
const hints: Partial<Record<PageType, string>> = {
  short_answer: 'Capital letters do not matter. Use * for any text, for example *whale*. The first answer that fits counts.',
  numeric: 'Type a number like 4.5, or a range like 4:5. The first answer that fits counts.',
}
const addWords: Partial<Record<PageType, string>> = { content: 'Add button', matching: 'Add pair' }

function Editor({ activityId, start, saved, save }: { activityId: number; start: Answer['lesson']['page']; saved: string; save: (page: Page) => Promise<number> }) {
  const navigate = useNavigate()
  const list = `/activities/${activityId}/lesson/pages`
  const form = useForm(pageForm, { mutationFn: save }, { values: start.page, saved, done: (id) => navigate(`${list}#page-${id}`) })
  const add = useRef<HTMLButtonElement>(null)
  const { type, answers } = form.values
  const [least, most] = rowLimits[type as PageType] ?? [answers.length, answers.length]
  const set = (rows: AnswerRow[]) => form.set('answers', rows)
  const submit = () => {
    // Also on the screen, so what is wrong is told at the right row.
    const filled = withoutEmpty(type, answers)
    set(filled)
    return form.submit({ answers: filled })
  }

  return (
    <Form form={{ ...form, submit }}>
      <Input label="Page title" required autoFocus maxLength={200} {...form.field('title')} />
      {isSignpost(type) ? (
        <p className="text-muted">{signs[type as PageType]}</p>
      ) : (
        <MarkdownField label={isQuestion(type) ? 'Question' : 'Page contents'} required={isQuestion(type)} rows={8} maxLength={200_000} {...form.field('body')} />
      )}
      {type === 'content' && <Checkbox label="Show this page in the lesson menu" {...form.field('in_menu')} />}
      {type === 'choice' && (
        <Checkbox label="More than one answer can be right" description="Students must choose every right answer and no wrong one." {...form.field('allows_several')} />
      )}

      <section className="space-y-4" aria-labelledby="answers">
        <h3 id="answers" className="text-xl/6 font-bold">
          {type === 'content' ? 'Buttons' : isSignpost(type) || type === 'essay' ? 'What comes next' : 'Answers'}
        </h3>
        {hints[type as PageType] && <p className="text-sm text-muted">{hints[type as PageType]}</p>}
        {answers.map((row: AnswerRow, i: number) => (
          <Row
            key={row.id}
            type={type}
            place={i}
            form={form.part(`answers.${i}`)}
            pages={start.pages}
            remove={
              least === most
                ? undefined
                : {
                    disabled: answers.length <= least,
                    onClick() {
                      set(answers.filter((one: AnswerRow) => one !== row))
                      // After the draw, because a full list has no button to add.
                      requestAnimationFrame(() => add.current?.focus())
                    },
                  }
            }
          />
        ))}
        <ErrorText>{form.errors.answers}</ErrorText>
        {answers.length < most && (
          <Button ref={add} icon="plus" onClick={() => set([...answers, newRow({ jump: type === 'content' ? 'next' : 'this' })])}>
            {addWords[type as PageType] ?? 'Add answer'}
          </Button>
        )}
      </section>

      <div className="flex flex-wrap gap-2">
        <Submit>Save page</Submit>
        <Button to={list}>Cancel</Button>
      </div>
    </Form>
  )
}

const textLabels: Partial<Record<PageType, string>> = { content: 'Button text', matching: 'Question', numeric: 'Number or range' }

/** One answer, button or pair. The first two of a matching page say what happens after a right and a wrong answer. */
function Row({
  type,
  place,
  form,
  pages,
  remove,
}: {
  type: PageType
  place: number
  form: BoundForm
  pages: { value: string; label: string }[]
  remove?: { disabled: boolean; onClick: () => void }
}) {
  const matching = type === 'matching'
  const outcome = matching && place < 2
  const pair = matching && !outcome
  const number = matching ? place - 1 : place + 1
  const which = place === 0 ? 'After a right answer' : 'After a wrong answer'
  return (
    <Card role="group" aria-label={outcome ? which : `Item ${number}`} className="space-y-4">
      {outcome ? (
        <p className="font-bold">{which}</p>
      ) : (
        !isSignpost(type) &&
        type !== 'essay' && (
          <div className="flex items-start gap-2">
            <div className={`grid min-w-0 flex-1 gap-4 ${pair ? 'sm:grid-cols-2' : ''}`}>
              <Input label={`${textLabels[type] ?? 'Answer'} ${number}`} maxLength={1000} {...form.field('text')} />
              {pair && <Input label="Belongs to" maxLength={300} {...form.field('match')} />}
            </div>
            {remove && <Button variant="ghost" icon="trash" className="mt-7" aria-label={`Remove ${number}`} {...remove} />}
          </div>
        )
      )}
      {!pair && (
        <>
          {isQuestion(type) && type !== 'essay' && <Textarea label="Feedback" rows={2} maxLength={5000} {...form.field('feedback')} />}
          <div className="grid gap-4 sm:grid-cols-2">
            <Select label="Leads to" options={[...Object.entries(jumps).map(([value, label]) => ({ value, label })), ...pages]} {...form.field('jump')} />
            {isQuestion(type) && <Input type="number" min={0} step="any" label={type === 'essay' ? 'Most points' : 'Points (more than 0 means right)'} {...form.field('points')} />}
          </div>
        </>
      )}
    </Card>
  )
}
