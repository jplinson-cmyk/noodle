import { useQuery } from '@tanstack/react-query'
import { type Tree, treeOf } from '../../../shared/resources.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { type Bound, Icon, Select, TextLink, Time } from '../../ui/index.ts'

type FileView = NonNullable<Answer['resources']['file']['shown']>['file']
type InFolder = Answer['resources']['folder']['files'][number]
type Facts = { type: string | null; size: string | null; uploadedAt: string | Date | null }

/** What the course page prints of resources. Every one of them asks this, and it is one question. */
export const useOnCoursePage = (courseId: number) => useQuery(trpc.resources.onCoursePage.queryOptions({ courseId }))

/** Shows a file inside the page. label: what a screen reader says. A file that no browser shows draws nothing. */
export function Player({ file: { kind, url }, label }: { file: FileView; label: string }) {
  if (kind === 'image') return <img src={url} alt={label} className="max-h-[80vh] max-w-full rounded-md" />
  // biome-ignore-start lint/a11y/useMediaCaption: a teacher uploads one file, without captions
  if (kind === 'video') return <video src={`${url}/play`} controls preload="metadata" aria-label={label} className="max-h-[80vh] w-full rounded-md bg-black" />
  if (kind === 'audio') return <audio src={`${url}/play`} controls preload="metadata" aria-label={label} className="w-full" />
  // biome-ignore-end lint/a11y/useMediaCaption: the same
  if (kind === 'pdf') return <iframe src={url} title={label} className="h-[80vh] w-full rounded-md border border-line bg-surface" />
  return null
}

/** What the teacher chose to show about a file, such as "PDF 1.2 MB". */
export const FileFacts = ({ facts: { type, size, uploadedAt } }: { facts: Facts }) => (
  <p className="flex flex-wrap gap-x-3 text-sm text-muted">
    {type && <span>{type}</span>}
    {size && <span>{size}</span>}
    {uploadedAt && (
      <span>
        Uploaded <Time value={uploadedAt} />
      </span>
    )}
  </p>
)

/** The files of a folder in their sub-folders, which open and close. */
export const FolderTree = ({ files, expanded }: { files: InFolder[]; expanded: boolean }) => <Branch tree={treeOf(files)} expanded={expanded} />

const Branch = ({ tree: { folders, files }, expanded }: { tree: Tree<InFolder>; expanded: boolean }) => (
  <ul className="space-y-1">
    {[...folders].map(([name, branch]) => (
      <li key={name}>
        <details open={expanded}>
          <summary className="flex cursor-pointer list-none items-center gap-2 rounded-sm py-1 font-medium [&::-webkit-details-marker]:hidden">
            <Icon name="chevron-right" size={16} className="shrink-0 transition-transform [details[open]>summary>&]:rotate-90" />
            <Icon name="folder" size={20} className="shrink-0 text-kind-resource" />
            <span className="min-w-0 wrap-anywhere">{name}</span>
          </summary>
          <div className="ps-6">
            <Branch tree={branch} expanded={expanded} />
          </div>
        </details>
      </li>
    ))}
    {files.map(({ id, name, url, kind, icon, size, addedAt }) => (
      <li key={id} className="flex flex-wrap items-center gap-x-3 py-1">
        <TextLink href={kind === 'other' ? `${url}/download` : url} newTab={kind !== 'other'} className="inline-flex min-w-0 items-center gap-2">
          <Icon name={icon} size={20} className="shrink-0" />
          <span className="min-w-0 wrap-anywhere">{name}</span>
        </TextLink>
        <span className="text-sm text-muted">
          {size}, <Time value={addedAt} />
        </span>
      </li>
    ))}
  </ul>
)

/** Yes or no, asked as a choice between two sentences. */
export const EitherOr = ({ label, no, yes, value, onChange, ...rest }: { label: string; no: string; yes: string } & Bound<boolean>) => (
  <Select label={label} options={{ false: no, true: yes }} {...rest} value={String(value)} onChange={(chosen) => onChange?.(chosen === 'true')} />
)

export const peopleAnswered = (count: number): string => (count === 0 ? 'Nobody has answered yet.' : count === 1 ? 'One person has answered.' : `${count} people have answered.`)
