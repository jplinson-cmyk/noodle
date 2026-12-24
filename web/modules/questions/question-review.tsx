import { sizeLabel } from '../../../shared/files.ts'
import { picksFromList, type Review } from '../../../shared/questions.ts'
import { Badge, FileList, Markdown } from '../../ui/index.ts'
import { GappedText } from './gapped-text.tsx'

const row = 'flex flex-wrap items-center gap-2 rounded-md border border-line bg-surface px-3 py-2'
const box = 'mt-1 rounded-md border border-line bg-surface p-3'

/** Right and wrong are also said in words, not by colour alone. Undefined: not to be told. */
const Mark = ({ right }: { right?: boolean }) =>
  right === undefined ? null : (
    <span className={right ? 'font-semibold text-success' : 'font-semibold text-danger'}>
      {right ? '\u2713' : '\u2717'}
      <span className="sr-only"> {right ? 'Right' : 'Wrong'}</span>
    </span>
  )

/** One answered question, for reading. It shows what the server sent, which leaves out what the reader may not know. mine: the reader gave this answer. */
export function QuestionReview({ review, mine = true }: { review: Review; mine?: boolean }) {
  const { question, blank, rightAnswer, feedback } = review
  return (
    <div className="space-y-4">
      {question.gaps ? <GapsReview review={review} /> : <Markdown text={question.prompt} />}
      {question.type !== 'description' && (
        <div className="space-y-3">
          {blank && <p className="font-medium">Not answered</p>}
          <Given review={review} given={mine ? 'Your answer' : 'Their answer'} />
          {(feedback.length > 0 || rightAnswer !== '') && (
            <div className="space-y-2 rounded-md border border-warning-line bg-warning-soft px-4 py-3">
              {feedback.map((text) => (
                <Markdown key={text} text={text} />
              ))}
              {rightAnswer !== '' && (
                <p className="wrap-anywhere">
                  <span className="font-medium">The right answer is:</span> {rightAnswer}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function GapsReview({ review: { question, response, correct } }: { review: Review }) {
  const gaps = new Map(question.gaps?.map((gap) => [gap.id, gap]))
  return (
    <GappedText
      text={question.prompt}
      gap={(id) => {
        const gap = gaps.get(id)
        if (!gap) return `[[${id}]]`
        const value = [response?.gaps?.[id] ?? []].flat()
        const text = gap.options ? gap.options.filter((option) => value.includes(option.id)).map((option) => option.text) : value
        return (
          <span className="inline-block max-w-full rounded-sm border border-line-strong bg-surface px-2 py-1 leading-normal">
            {text.join(', ') || <span className="text-muted">empty</span>} <Mark right={correct?.[id]} />
          </span>
        )
      }}
    />
  )
}

function Given({ review: { question, response, blank, correct, rightOptions }, given }: { review: Review; given: string }) {
  const { type, options = [], stems = [], items = [], format } = question
  const textOf = (list: { id: string; text: string }[], id: string | undefined) => list.find((one) => one.id === id)?.text
  if (picksFromList(type)) {
    return (
      <ul className="space-y-2">
        {options.map((option) => (
          <li key={option.id} className={row}>
            <span className="wrap-anywhere">{option.text}</span>
            {response?.selected?.includes(option.id) && (
              <>
                <Badge tone="info">{given}</Badge>
                <Mark right={correct?.[option.id]} />
              </>
            )}
            {rightOptions.includes(option.id) && <Badge tone="success">Right answer</Badge>}
          </li>
        ))}
      </ul>
    )
  }
  if (type === 'matching') {
    return (
      <ul className="space-y-2">
        {stems.map((stem) => (
          <li key={stem.id} className={row}>
            <span className="wrap-anywhere">{stem.text}</span>
            <span aria-hidden="true">&rarr;</span>
            <span className="wrap-anywhere">{textOf(options, response?.pairs?.[stem.id]) ?? 'Not answered'}</span>
            <Mark right={correct?.[stem.id]} />
          </li>
        ))}
      </ul>
    )
  }
  if (blank || question.gaps) return null
  if (type === 'ordering') {
    return (
      <ol className="space-y-2">
        {response?.order?.map((id, place) => (
          <li key={id} className={row}>
            <span className="text-sm text-muted">{place + 1}</span>
            <span className="wrap-anywhere">{textOf(items, id)}</span>
            <Mark right={correct?.[place]} />
          </li>
        ))}
      </ol>
    )
  }
  if (type === 'essay') {
    return (
      <div>
        <p className="text-sm text-muted">{given}</p>
        {response?.text &&
          (format?.startsWith('editor') ? (
            <Markdown className={box} text={response.text} />
          ) : (
            <p className={`${box} wrap-anywhere whitespace-pre-wrap ${format === 'monospaced' ? 'font-mono' : ''}`}>{response.text}</p>
          ))}
        <FileList className="mt-2" files={(response?.files ?? []).map((file) => ({ ...file, url: `/quiz-files/${file.id}`, size: sizeLabel(file.size) }))} />
      </div>
    )
  }
  return (
    <p className="wrap-anywhere">
      <span className="text-sm text-muted">{given}:</span> {response?.text} {response?.unit} <Mark right={correct?.text} />
    </p>
  )
}
