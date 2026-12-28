import { useMutation, useQuery } from '@tanstack/react-query'
import { pageFiles } from '../../../shared/knowledge.ts'
import type { WikiPlace } from '../../../shared/knowledge-text.ts'
import { trpc } from '../../app/api.ts'
import { Button, Card, EmptyState, FileField, Form, Icon, Load, Submit, TextLink, Time, useForm } from '../../ui/index.ts'
import { act } from './act.ts'
import type { Tab } from './wiki-parts.tsx'

/** The files of a page, and how to use them in its text. */
export function Files({ at, wiki: { canWrite } }: Tab) {
  const query = useQuery(trpc.knowledge.wiki.files.queryOptions(at))
  const remove = useMutation(trpc.knowledge.wiki.removeFile.mutationOptions(act('File removed.')))
  return (
    <Load query={query}>
      {({ files, maxMb }) => (
        <div className="max-w-3xl space-y-4">
          {files.length === 0 ? (
            <Card>
              <EmptyState icon="paper-clip" title="No files on this page" />
            </Card>
          ) : (
            <ul className="divide-y divide-line rounded-md border border-line bg-surface">
              {files.map(({ id, name, url, size, icon, kind, by, at: added, canRemove }) => (
                <li key={id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
                  <Icon name={icon} size={20} className="shrink-0 text-muted" />
                  <div className="min-w-0 flex-1">
                    <TextLink href={url} newTab className="font-medium wrap-anywhere">
                      {name}
                    </TextLink>
                    <span className="block text-sm wrap-anywhere text-muted">
                      {size}, {by}, <Time value={added} />
                    </span>
                    {canWrite && (
                      <span className="block text-sm text-muted">
                        To use it in the text, paste:{' '}
                        <code className="wrap-anywhere">
                          {kind === 'image' && '!'}[{name.replace(/[[\]]/g, '')}]({url})
                        </code>
                      </span>
                    )}
                  </div>
                  {canRemove && (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Delete ${name}`}
                      confirm="Delete this file for good? Pages that use it will no longer show it."
                      busy={remove.isPending && remove.variables.fileId === id}
                      onClick={() => remove.mutate({ ...at, fileId: id })}
                    >
                      Delete
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {canWrite && <AddFiles at={at} maxMb={maxMb} />}
        </div>
      )}
    </Load>
  )
}

function AddFiles({ at, maxMb }: { at: WikiPlace; maxMb: number }) {
  const form = useForm(pageFiles, trpc.knowledge.wiki.addFiles.mutationOptions(), {
    values: { uploads: [] },
    input: (values) => ({ ...at, ...values }),
    saved: 'Files added.',
    done: (): void => form.reset(),
  })
  return (
    <Form form={form} className="space-y-4">
      <FileField label="Add files" multiple max={10} maxMb={maxMb} {...form.field('uploads')} />
      <Submit>Save files</Submit>
    </Form>
  )
}
