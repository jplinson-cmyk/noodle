import { useMutation } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { maxPageText, pageFields } from '../../../shared/knowledge.ts'
import { newerText, type WikiPlace, wikiUrl } from '../../../shared/knowledge-text.ts'
import { queryClient, trpc } from '../../app/api.ts'
import { failure } from '../../app/failure.ts'
import { useUnsaved } from '../../app/unsaved.ts'
import { Alert, Button, Form, Loading, MarkdownField, Submit, toast, useForm } from '../../ui/index.ts'
import type { Tab } from './wiki-parts.tsx'

/** Holds the page for one writer. While somebody else has it, it says who. */
export function Edit({ at, wiki: { staff } }: Tab) {
  const { mutate, data, error } = useMutation(trpc.knowledge.wiki.startWriting.mutationOptions())
  const begin = (force = false) => mutate({ ...at, force })
  // Once, when the tab opens: a second time would bring newer text than the one in the box. The place in the address is the key of this tab.
  useEffect(() => begin(), [])

  if (error) {
    return (
      <Alert tone="danger" role="alert">
        <p>{failure(error).message}</p>
        <Button size="sm" className="mt-3" onClick={() => begin()}>
          Try again
        </Button>
      </Alert>
    )
  }
  if (!data) return <Loading />
  if (data.writer === null) return <WriteForm at={at} start={data} />
  return (
    <Alert tone="warning">
      <p>{data.writer} is writing in this page now. Wait until they have finished, so that nobody loses text.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" onClick={() => begin()}>
          Try again
        </Button>
        {staff && (
          <Button size="sm" confirm="Take over this page? The other person may not be able to save their text without checking yours first." onClick={() => begin(true)}>
            Take over
          </Button>
        )}
      </div>
    </Alert>
  )
}

const saved = { created: 'Page created.', saved: 'New version saved.', same: 'Nothing changed: the text was the same already.' }

function WriteForm({ at, start }: { at: WikiPlace; start: { body: string; number: number } }) {
  const navigate = useNavigate()
  /** The version that the text goes on from. */
  const base = useRef(start.number)
  const [other, setOther] = useState<string | null>(null)
  const { mutate: keep } = useMutation(trpc.knowledge.wiki.keepWriting.mutationOptions({ onSuccess: ({ writer }) => setOther(writer) }))
  const stop = useMutation(trpc.knowledge.wiki.stopWriting.mutationOptions())

  // A page that is not there yet has nothing to hold.
  const isNew = start.number === 0
  useEffect(() => {
    if (isNew) return
    const timer = setInterval(() => keep(at), 60_000)
    return () => clearInterval(timer)
  }, [isNew, keep])

  const form = useForm(
    pageFields,
    trpc.knowledge.wiki.save.mutationOptions({
      // The writer has read now that there is a newer text, so the next save may go over it. The history keeps both.
      onError: async (error) => {
        if (failure(error).fields.body !== newerText) return
        const { wiki } = await queryClient.fetchQuery(trpc.knowledge.wiki.page.queryOptions(at, { staleTime: 0 }))
        base.current = wiki?.page?.number ?? 0
      },
    }),
    {
      values: { body: start.body },
      input: (values) => ({ ...at, ...values, base: base.current }),
      done: (result) => {
        toast(saved[result], 'success')
        navigate(wikiUrl(at))
      },
    },
  )
  useUnsaved(form.values.body !== start.body)
  return (
    <Form form={form} className="space-y-4">
      {other !== null && (
        <Alert tone="danger" role="alert">
          {other} is writing in this page now. Your text is still here, but you cannot save it until they have finished.
        </Alert>
      )}
      <MarkdownField
        label="Page text"
        required
        rows={16}
        maxLength={maxPageText}
        description="Write [[Page name]] to link to another page, or [[Page name|other words]] to show other words. Follow a link to a page that does not exist yet to write it."
        {...form.field('body')}
      />
      <div className="flex flex-wrap gap-3">
        <Submit>Save</Submit>
        <Button
          onClick={() => {
            stop.mutate(at)
            navigate(wikiUrl(at))
          }}
        >
          Cancel
        </Button>
      </div>
    </Form>
  )
}
