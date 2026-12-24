import { useMutation } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { z } from 'zod'
import { groupModeLabels } from '../../../shared/course.ts'
import { attachmentSizeLabels, countWords } from '../../../shared/forums.ts'
import { type Answer, queryClient, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Alert, Avatar, Badge, type Bound, Button, FileField, Form, Modal, ModalButtons, ModalClose, Select, Submit, Time, toast, useForm } from '../../ui/index.ts'

type Forums = Answer['forums']

/** For a button that works at once. What was done, or what went wrong, comes as a short message. */
export const act = <Input,>(done?: string | ((input: Input) => string)) => ({
  ...told,
  onSuccess: (_: unknown, input: Input) => {
    if (done) toast(typeof done === 'string' ? done : done(input), 'success')
    // Everything is asked for again already. Until it is there the button keeps its new state, or it would jump back for a moment.
    return queryClient.refetchQueries({ type: 'active' }, { cancelRefetch: false })
  },
})

/** The buttons for one discussion, which stand in the list and on its own page. */
export function useDiscussionActions(discussionId: number, removed?: () => void) {
  const star = useMutation(trpc.forums.star.mutationOptions(act()))
  const pin = useMutation(trpc.forums.pin.mutationOptions(act()))
  const lock = useMutation(trpc.forums.lock.mutationOptions(act()))
  const remove = useMutation(trpc.forums.remove.mutationOptions(act('Discussion removed.')))
  return {
    star: (on: boolean) => star.mutate({ discussionId, on }),
    pin: (on: boolean) => pin.mutate({ discussionId, on }),
    lock: (on: boolean) => lock.mutate({ discussionId, on }),
    remove: () => remove.mutate({ discussionId }, { onSuccess: removed }),
  }
}
export const removeQuestion = 'Delete this discussion and all its replies? Students will no longer see it.'

const target = z.object({ activityId: z.number({ error: 'Choose a forum.' }).int() })

export function MoveDiscussion({
  discussion,
  forums,
  onClose,
}: {
  /** Null: the dialog is closed. */
  discussion: { id: number; title: string } | null
  forums: { id: number; title: string }[]
  onClose: () => void
}) {
  return (
    <Modal title="Move this discussion" description={discussion?.title} size="sm" open={discussion !== null} onOpenChange={(open) => open || onClose()}>
      {discussion && <MoveForm discussionId={discussion.id} forums={forums} onClose={onClose} />}
    </Modal>
  )
}

function MoveForm({ discussionId, forums, onClose }: { discussionId: number; forums: { id: number; title: string }[]; onClose: () => void }) {
  const form = useForm(target, trpc.forums.move.mutationOptions(), {
    // Nothing is chosen yet, and the schema says so when it is sent like that.
    values: { activityId: null as unknown as number },
    input: ({ activityId }) => ({ discussionId, activityId }),
    done: onClose,
    saved: 'Discussion moved.',
  })
  return (
    <Form form={form}>
      <Select label="Move to" required empty="Choose a forum" options={forums.map(({ id, title }) => ({ value: id, label: title }))} {...form.field('activityId')} />
      <ModalButtons>
        <ModalClose>
          <Button>Cancel</Button>
        </ModalClose>
        <Submit>Move</Submit>
      </ModalButtons>
    </Form>
  )
}

/** Who looks at which group. Nothing when the forum has no groups. */
export function GroupMenu({ menu, value, staff, onChange }: { menu: Forums['board']['menu']; value: number | null; staff: boolean; onChange: (group: number) => void }) {
  if (!menu) return null
  if (menu.groups.length === 0) return menu.mode === 'separate' && !staff ? <p className="mb-4 text-muted">You are not in a group.</p> : null
  return (
    <Select
      className="mb-4 max-w-xs"
      label={groupModeLabels[menu.mode]}
      empty={menu.everyone ? 'All participants' : 'All my groups'}
      options={menu.groups.map(({ id, name }) => ({ value: id, label: name }))}
      value={value}
      onChange={(group: number | null) => onChange(group ?? 0)}
    />
  )
}

/** Before a post is written: how many somebody may still make for now. */
export function Allowance({ allowance }: { allowance: Forums['startForm']['allowance'] }) {
  if (!allowance || (!allowance.blocked && !allowance.warn)) return null
  return (
    <Alert tone="warning" className="mb-4">
      {allowance.blocked
        ? `You have reached the limit of ${allowance.limit} posts for now. Try again later.`
        : `You have made ${allowance.posted} of the ${allowance.limit} posts allowed here for now.`}
    </Alert>
  )
}

/** kept: how many files the post already has. */
export function Attachments({ files: { most, kb }, kept = 0, field }: { files: { most: number; kb: number }; kept?: number; field: Bound }) {
  const left = most - kept
  if (left <= 0) return null
  const size = attachmentSizeLabels[kb]
  return (
    <FileField
      multiple
      max={left}
      label="Attachment"
      description={left === 1 ? `One file of up to ${size}.` : `Up to ${left} files of ${size} each.`}
      // The field itself counts in whole MB, and a forum can allow less than one.
      prepare={async (file) => {
        if (file.size > kb * 1024) throw new Error(`Each file can be up to ${size} here.`)
        return file
      }}
      {...field}
    />
  )
}

export const Unread = ({ count }: { count: number }) => (count > 0 ? <Badge tone="info">{count} unread</Badge> : null)

/** Who wrote something, and when. */
export const By = ({ name, at }: { name: string; at: string | null }) => (
  <>
    by {name} - <Time value={at} />
  </>
)

/** The person, the title and the date above a message. */
export const Author = ({ picture, name, children }: { picture: string | null; name: string; children: ReactNode }) => (
  <div className="flex items-start gap-3">
    <Avatar name={name} picture={picture} />
    <div className="min-w-0 flex-1">{children}</div>
  </div>
)

export const repliesText = (count: number): string => (count === 0 ? 'No replies' : countWords(count, 'reply', 'replies'))
