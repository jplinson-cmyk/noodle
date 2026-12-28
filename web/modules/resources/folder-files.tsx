import { useMutation, useQuery } from '@tanstack/react-query'
import { endingAt, fileName, newFiles } from '../../../shared/resources.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Button, Card, EmptyState, FileField, Form, Heading, Input, Modal, ModalButtons, Submit, Table, TextLink, Time, useForm } from '../../ui/index.ts'

type File = Answer['resources']['folderFiles']['files'][number]
const known = 'folder-names'

/** Where a teacher adds, moves, renames and deletes the files of a folder. */
export default function FolderFiles() {
  const activityId = useNumber('activity')
  const query = useQuery(trpc.resources.folderFiles.queryOptions({ activityId }))
  return (
    <ActivityPage activityId={activityId} query={query} heading="Edit files">
      {({ files, maxMb }) => (
        <div className="space-y-6">
          <AddFiles activityId={activityId} maxMb={maxMb} />
          <datalist id={known}>{[...new Set(files.map((file) => file.folder))].map((folder) => folder && <option key={folder} value={folder} />)}</datalist>
          {files.length === 0 ? <EmptyState icon="folder-open" title="This folder is empty" /> : <Files activityId={activityId} files={files} />}
          <Button to={`/activities/${activityId}`}>Back to the folder</Button>
        </div>
      )}
    </ActivityPage>
  )
}

function AddFiles({ activityId, maxMb }: { activityId: number; maxMb: number }) {
  const form = useForm(newFiles, trpc.resources.addFiles.mutationOptions(), {
    values: { uploads: [], into: '' },
    input: (values) => ({ activityId, ...values }),
    done: (): void => form.reset(),
  })
  return (
    <Card>
      <Form form={form}>
        <Heading level={3}>Add files</Heading>
        <FileField label="Files" multiple required maxMb={maxMb} {...form.field('uploads')} />
        <Input
          label="Put them in this sub-folder (optional)"
          description="Write a new name to make one. Use a / for a folder inside a folder, such as Week 1/Slides."
          maxLength={200}
          list={known}
          {...form.field('into')}
        />
        <Submit className="self-start">Add</Submit>
      </Form>
    </Card>
  )
}

function Files({ activityId, files }: { activityId: number; files: File[] }) {
  const remove = useMutation(trpc.resources.removeFile.mutationOptions(told))
  return (
    <Table
      label="Files in this folder"
      head={
        <>
          <th scope="col">Name</th>
          <th scope="col">Sub-folder</th>
          {/* A phone keeps the buttons in view; the folder itself shows size and date. */}
          <th scope="col" className="max-sm:hidden">
            Size
          </th>
          <th scope="col" className="max-sm:hidden">
            Added
          </th>
          <th scope="col">
            <span className="sr-only">Actions</span>
          </th>
        </>
      }
    >
      {files.map((file) => (
        <tr key={file.id}>
          <th scope="row" className="min-w-24">
            <TextLink href={file.url} newTab className="wrap-anywhere">
              {file.name}
            </TextLink>
          </th>
          <td className="wrap-anywhere">{file.folder ?? '-'}</td>
          <td className="whitespace-nowrap max-sm:hidden">{file.size}</td>
          <td className="whitespace-nowrap max-sm:hidden">
            <Time value={file.addedAt} />
          </td>
          <td>
            <div className="flex justify-end gap-1">
              <Modal title={`Rename or move ${file.name}`} trigger={<Button size="sm" variant="ghost" icon="pencil" aria-label={`Rename or move ${file.name}`} />}>
                {(close) => <ChangeFile activityId={activityId} file={file} close={close} />}
              </Modal>
              <Button
                size="sm"
                variant="ghost"
                icon="trash"
                aria-label={`Delete ${file.name}`}
                confirm={`Delete ${file.name}? This cannot be undone.`}
                onClick={() => remove.mutate({ activityId, fileId: file.id })}
              />
            </div>
          </td>
        </tr>
      ))}
    </Table>
  )
}

function ChangeFile({ activityId, file: { id: fileId, name, folder }, close }: { activityId: number; file: File; close: () => void }) {
  const at = endingAt(name)
  const form = useForm(fileName, trpc.resources.changeFile.mutationOptions(), {
    values: { name: name.slice(0, at), folder: folder ?? '' },
    input: (values) => ({ activityId, fileId, ...values }),
    done: close,
  })
  return (
    <Form form={form}>
      <Input label={at < name.length ? `Name, without the ending ${name.slice(at)}` : 'Name'} required autoFocus maxLength={200} {...form.field('name')} />
      <Input label="Sub-folder" maxLength={200} list={known} {...form.field('folder')} />
      <ModalButtons>
        <Button onClick={close}>Cancel</Button>
        <Submit>Save</Submit>
      </ModalButtons>
    </Form>
  )
}
