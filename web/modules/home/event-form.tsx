import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { eventForm } from '../../../shared/home.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import {
  Button,
  Checkbox,
  DateTimeField,
  Form,
  Input,
  LinkButton,
  Load,
  MarkdownField,
  Modal,
  ModalButtons,
  ModalClose,
  RadioGroup,
  Select,
  Submit,
  toast,
  useForm,
} from '../../ui/index.ts'

export type AskedEvent = { act: 'new'; day: string | null } | { act: 'edit'; id: number } | { act: 'delete'; id: number; title: string; repeats: boolean }

/** The windows for a new event, for one that is there, and for deleting one. The page holds what was asked. */
export function EventWindow({ asked, close }: { asked: AskedEvent | null; close: () => void }) {
  return (
    <>
      <Modal title={asked?.act === 'edit' ? 'Edit event' : 'New event'} size="lg" open={asked?.act === 'new' || asked?.act === 'edit'} onOpenChange={(open) => open || close()}>
        {asked && asked.act !== 'delete' && <EventLoader id={asked.act === 'edit' ? asked.id : null} day={asked.act === 'new' ? asked.day : null} close={close} />}
      </Modal>
      <Modal title="Delete event" size="sm" open={asked?.act === 'delete'} onOpenChange={(open) => open || close()}>
        {asked?.act === 'delete' && <DeleteEvent {...asked} close={close} />}
      </Modal>
    </>
  )
}

function EventLoader({ id, day, close }: { id: number | null; day: string | null; close: () => void }) {
  // Asked anew every time: the next full hour is another one later.
  const start = useQuery(trpc.home.eventForm.queryOptions({ id, day }, { gcTime: 0 }))
  return <Load query={start}>{(data) => <EventFields id={id} start={data} close={close} />}</Load>
}

function EventFields({ id, start, close }: { id: number | null; start: Answer['home']['eventForm']; close: () => void }) {
  const [more, setMore] = useState(id !== null)
  const form = useForm(eventForm, trpc.home.saveEvent.mutationOptions(), { values: start.values, input: (form) => ({ id, form }), done: close, saved: 'Event saved.' })
  const { type, duration, repeat } = form.values
  const listed = (items: { id: number; title: string }[]) => items.map((item) => ({ value: item.id, label: item.title }))
  // What is wrong must not hide behind "Show more".
  const open = more || ['description', 'location', 'ends_at', 'minutes', 'weeks'].some((name) => form.errors[name])

  return (
    <Form form={form} className="form-rows flex flex-col gap-5">
      <Input label="Event title" maxLength={200} required {...form.field('title')} />
      <DateTimeField label="Date and time" required {...form.field('starts_at')} />
      {id === null ? (
        <Select label="Type of event" options={start.types as Record<string, string>} {...form.field('type')} />
      ) : (
        <p>
          <span className="text-muted">Type of event:</span> {start.kind}
        </p>
      )}
      {id === null && type === 'course' && <Select label="Course" required empty="Choose a course" options={listed(start.courses)} {...form.field('course_id')} />}
      {id === null && type === 'group' && <Select label="Group" required empty="Choose a group" options={listed(start.groups)} {...form.field('group_id')} />}
      <div>
        <LinkButton aria-expanded={open} aria-controls="event-more" onClick={() => setMore(!open)}>
          {open ? 'Show less' : 'Show more'}
        </LinkButton>
      </div>
      <div id="event-more" className={open ? 'flex flex-col gap-5' : 'hidden'}>
        <MarkdownField label="Description" rows={4} {...form.field('description')} />
        <Input label="Location" maxLength={200} {...form.field('location')} />
        <RadioGroup label="Duration" options={{ none: 'Without duration', until: 'Until', minutes: 'Duration in minutes' }} {...form.field('duration')} />
        {duration === 'until' && <DateTimeField label="Until" required {...form.field('ends_at')} />}
        {duration === 'minutes' && <Input label="Minutes" type="number" min={1} max={10080} inputClass="max-w-32" required {...form.field('minutes')} />}
        {id === null && <Checkbox label="Repeat this event" {...form.field('repeat')} />}
        {id === null && repeat && <Input label="Repeat weekly, creating altogether" type="number" min={2} max={52} inputClass="max-w-32" required {...form.field('weeks')} />}
      </div>
      {start.repeats && <Checkbox label="Also change the other events in this series" {...form.field('whole_series')} />}
      <ModalButtons>
        <ModalClose>
          <Button>Cancel</Button>
        </ModalClose>
        <Submit>Save</Submit>
      </ModalButtons>
    </Form>
  )
}

function DeleteEvent({ id, title, repeats, close }: { id: number; title: string; repeats: boolean; close: () => void }) {
  const [wholeSeries, setWholeSeries] = useState(false)
  const done = () => {
    toast('Event deleted.')
    close()
  }
  const remove = useMutation(trpc.home.deleteEvent.mutationOptions({ ...told, onSuccess: done }))
  return (
    <>
      <p className="wrap-anywhere">Delete &quot;{title}&quot;? This cannot be undone.</p>
      {repeats && <Checkbox className="mt-4" label="Also delete the other events in this series" value={wholeSeries} onChange={setWholeSeries} />}
      <ModalButtons>
        <ModalClose>
          <Button>Cancel</Button>
        </ModalClose>
        <Button variant="danger" busy={remove.isPending} onClick={() => remove.mutate({ id, wholeSeries })}>
          Delete
        </Button>
      </ModalButtons>
    </>
  )
}
