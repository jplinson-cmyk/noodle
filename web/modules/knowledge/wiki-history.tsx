import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { compareLines, type LineChange, type WikiPlace, wikiUrl } from '../../../shared/knowledge-text.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Badge, Button, Card, ErrorText, Load, Pagination, Table, Time, useList } from '../../ui/index.ts'
import { act } from './act.ts'
import { PageText, type Tab } from './wiki-parts.tsx'

/** Every version of a page: to read, to compare, to bring back. */
export function History({ at, wiki: { canWrite, staff } }: Tab) {
  const navigate = useNavigate()
  const [{ page }] = useList({ page: 1 })
  const query = useQuery(trpc.knowledge.wiki.history.queryOptions({ ...at, page }, { placeholderData: keepPreviousData }))
  /** One version, or the two that are compared. */
  const [shown, setShown] = useState<number[]>([])
  const [chosen, setChosen] = useState<{ from?: number; to?: number }>({})
  const [wrong, setWrong] = useState<string | null>(null)
  const restore = useMutation(
    trpc.knowledge.wiki.restoreVersion.mutationOptions(
      act((input: { number: number }, changed: boolean) => (changed ? `Version ${input.number} is the current text again.` : 'Nothing changed: the text was the same already.')),
    ),
  )
  const remove = useMutation(trpc.knowledge.wiki.removeVersion.mutationOptions(act((input: { number: number }) => `Version ${input.number} deleted.`)))

  const compare = () => {
    const { from, to } = chosen
    const problem = !from || !to ? 'Choose two versions to compare.' : from === to ? 'Choose two different versions.' : null
    setWrong(problem)
    if (from && to && !problem) setShown([from, to])
  }
  const radio = (side: 'from' | 'to', number: number) => (
    <input
      type="radio"
      name={side}
      className="choice"
      aria-label={`Compare ${side} version ${number}`}
      checked={chosen[side] === number}
      onChange={() => setChosen({ ...chosen, [side]: number })}
    />
  )

  return (
    <div className="space-y-4">
      {shown.length > 0 && <Result key={shown.join()} at={at} numbers={shown} />}
      <Load query={query}>
        {({ versions, total, current, page, perPage }) => (
          <>
            <Table
              label="Versions of this page"
              head={
                <>
                  <th scope="col">Version</th>
                  <th scope="col">From</th>
                  <th scope="col">To</th>
                  <th scope="col">Written by</th>
                  <th scope="col">Date</th>
                  <th scope="col">Actions</th>
                </>
              }
            >
              {versions.map(({ number, writer, written_at }) => (
                <tr key={number}>
                  <th scope="row">
                    {number} {number === current && <Badge tone="info">Current</Badge>}
                  </th>
                  <td>{radio('from', number)}</td>
                  <td>{radio('to', number)}</td>
                  <td>{writer}</td>
                  <td className="whitespace-nowrap">
                    <Time value={written_at} />
                  </td>
                  <td>
                    <div className="flex gap-1">
                      <Button size="sm" variant="ghost" aria-label={`Show version ${number}`} onClick={() => setShown([number])}>
                        Show
                      </Button>
                      {canWrite && number !== current && (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Restore version ${number}`}
                          confirm={`Make version ${number} the current text again? The newer versions stay in the history.`}
                          busy={restore.isPending && restore.variables.number === number}
                          onClick={() => restore.mutate({ ...at, number }, { onSuccess: () => navigate(wikiUrl(at)) })}
                        >
                          Restore
                        </Button>
                      )}
                      {staff && (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Delete version ${number}`}
                          confirm={`Delete version ${number} for good? You cannot bring it back.`}
                          busy={remove.isPending && remove.variables.number === number}
                          onClick={() => {
                            if (shown.includes(number)) setShown([])
                            setChosen({})
                            remove.mutate({ ...at, number })
                          }}
                        >
                          Delete
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </Table>
            <Pagination page={page} perPage={perPage} total={total} />
            {total > 1 && (
              <div className="space-y-2">
                <div role="alert">
                  <ErrorText>{wrong}</ErrorText>
                </div>
                <Button onClick={compare}>Compare selected</Button>
              </div>
            )}
          </>
        )}
      </Load>
    </div>
  )
}

type Texts = Answer['knowledge']['wiki']['versions']

function Result({ at, numbers }: { at: WikiPlace; numbers: number[] }) {
  const query = useQuery(trpc.knowledge.wiki.versions.queryOptions({ ...at, numbers }, { staleTime: Number.POSITIVE_INFINITY }))
  return <Load query={query}>{(texts) => <Shown at={at} texts={texts} />}</Load>
}

function Shown({ at, texts: [old, now] }: { at: WikiPlace; texts: Texts }) {
  // It opens above the button that was pressed, so the reader has to be led there.
  const section = useRef<HTMLElement>(null)
  useEffect(() => section.current?.focus(), [])
  const changes = useMemo(() => (old && now ? compareLines(old.body, now.body) : []), [old, now])
  if (!old) return null
  return (
    <section ref={section} tabIndex={-1} aria-labelledby="result" className="scroll-mt-20 space-y-3 outline-none">
      <h3 id="result" className="text-xl/6 font-bold">
        {now ? `From version ${old.number} to version ${now.number}` : `Version ${old.number}`}
      </h3>
      {now ? (
        <>
          {changes.every((change) => change.kind === 'same') && <p>These two versions are the same.</p>}
          <Card className="font-mono text-sm">
            {changes.map((change, i) => (
              <Line key={i} {...change} />
            ))}
          </Card>
        </>
      ) : (
        <>
          <p className="text-sm wrap-anywhere text-muted">
            {old.writer}, <Time value={old.written_at} />
          </p>
          <Card>
            <PageText at={at} text={old.body} unwritten={old.unwritten} />
          </Card>
        </>
      )}
    </section>
  )
}

const text = 'block whitespace-pre-wrap wrap-anywhere no-underline'

function Line({ kind, line }: LineChange) {
  if (kind === 'same') {
    return (
      <div className={text}>
        <span aria-hidden="true">&nbsp; </span>
        {line}
      </div>
    )
  }
  const removed = kind === 'removed'
  const Tag = removed ? 'del' : 'ins'
  return (
    <Tag className={`${text} ${removed ? 'bg-danger-soft text-danger' : 'bg-success-soft text-success'}`}>
      <span aria-hidden="true">{removed ? '−' : '+'} </span>
      <span className="sr-only">{removed ? 'Removed:' : 'Added:'} </span>
      {line}
    </Tag>
  )
}
