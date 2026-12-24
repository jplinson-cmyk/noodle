import { useMutation, useQuery } from '@tanstack/react-query'
import { emailVisibilities, profileForm } from '../../../shared/accounts.ts'
import { countries } from '../../../shared/countries.ts'
import { timeZones } from '../../../shared/time.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { failure } from '../../app/failure.ts'
import {
  Alert,
  Avatar,
  Button,
  Checkbox,
  FieldGroup,
  FileField,
  Form,
  FormSection,
  Input,
  LinkButton,
  Load,
  MarkdownField,
  PageHeader,
  Select,
  Submit,
  toast,
  useForm,
} from '../../ui/index.ts'

const countryOptions = Object.entries(countries).map(([value, label]) => ({ value, label }))
const zoneOptions = timeZones().map((zone) => ({ value: zone, label: zone.replaceAll('_', ' ') }))

export default function Profile() {
  return (
    <>
      <PageHeader title="Edit profile" breadcrumbs={[{ label: 'Preferences', to: '/user/preferences' }, { label: 'Edit profile' }]} />
      <Load whole query={useQuery(trpc.accounts.profile.queryOptions())}>
        {(profile) => <ProfileForm profile={profile} />}
      </Load>
    </>
  )
}

/** The middle square, at the size it is shown at most. Also leaves out where the photo was taken. */
async function square(file: File): Promise<File> {
  const picture = await createImageBitmap(file).catch(() => null)
  const side = picture ? Math.min(picture.width, picture.height) : 0
  const size = Math.min(512, side)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const pen = canvas.getContext('2d')
  // Not a picture this browser knows: the server says what is wrong with it.
  if (!picture || !pen) return file
  // A JPG has no see-through parts; they would turn black.
  pen.fillStyle = 'white'
  pen.fillRect(0, 0, size, size)
  pen.drawImage(picture, (picture.width - side) / 2, (picture.height - side) / 2, side, side, 0, 0, size, size)
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.9))
  return blob ? new File([blob], `${file.name.replace(/\.[^.]+$/, '')}.jpg`, { type: 'image/jpeg' }) : file
}

function ProfileForm({ profile }: { profile: Answer['accounts']['profile'] }) {
  const { verified, picture, timezoneForced, siteTimezone, ...values } = profile
  const once = { current_password: '', picture: null, remove_picture: false }
  const form = useForm(profileForm, trpc.accounts.saveProfile.mutationOptions(), {
    values: { ...values, ...once },
    done({ emailChanged }, sent) {
      toast(emailChanged ? 'Saved. Open the link we sent to your new address to confirm it.' : 'Saved.', 'success')
      form.reset({ ...sent, ...once })
    },
  })
  const again = useMutation(
    trpc.accounts.resendVerifyLink.mutationOptions({
      onSuccess: () => toast('We sent a new link to your email address.'),
      onError: (error) => toast(failure(error).message, 'danger'),
    }),
  )

  return (
    <Form form={form} className="max-w-4xl">
      <FormSection title="General" open>
        <Input label="Full name" required autoComplete="name" {...form.field('name')} />
        <Input label="Email address" type="email" required autoComplete="email" {...form.field('email')} />
        {!verified && (
          <Alert tone="warning">
            This address is not confirmed yet.{' '}
            <LinkButton className="font-medium underline" disabled={again.isPending} onClick={() => again.mutate()}>
              Send the link again
            </LinkButton>
          </Alert>
        )}
        <Input
          label="Current password"
          type="password"
          autoComplete="current-password"
          help="Only needed to change your email address. Your old address gets a message about the change."
          {...form.field('current_password')}
        />
        <Select
          label="Email visibility"
          help="Teachers of your courses and site staff can always see your address."
          options={emailVisibilities}
          {...form.field('email_visibility')}
        />
        <Input label="City or town" maxLength={120} {...form.field('city')} />
        <Select label="Country" autoComplete="country" empty="Choose a country" options={countryOptions} {...form.field('country')} />
        <Select
          label="Timezone"
          help="Dates and times are shown in this timezone."
          disabled={timezoneForced}
          empty={`Same as the site (${siteTimezone})`}
          options={zoneOptions}
          {...form.field('timezone')}
        />
        <MarkdownField label="Description" description="Shown on your profile page." rows={5} {...form.field('description')} />
      </FormSection>

      <FormSection title="User picture">
        <FieldGroup label="Current picture">
          <Avatar name={profile.name} picture={picture} size={100} />
          {picture ? <Checkbox label="Remove this picture" {...form.field('remove_picture')} /> : <p className="text-sm text-muted">No picture yet, so your initials are shown.</p>}
        </FieldGroup>
        <FileField
          label="New picture"
          accept="image/jpeg,image/png,image/webp"
          description="JPG, PNG or WebP. The middle square is used."
          prepare={square}
          {...form.field('picture')}
        />
        <Input label="Picture description" maxLength={200} {...form.field('avatar_description')} />
      </FormSection>

      <FormSection title="Interests">
        <Input label="List of interests" help="Put a comma between them." maxLength={500} {...form.field('interests')} />
      </FormSection>

      <FormSection title="Optional">
        <Input label="Web page" type="url" placeholder="https://" {...form.field('web_page')} />
        <Input label="Phone" type="tel" autoComplete="tel" help="Only you and site staff see this." {...form.field('phone')} />
        <Checkbox label="Email me about course activity" description="Notifications on this site and security emails always arrive." {...form.field('email_notifications')} />
      </FormSection>

      <div className="mt-6 flex flex-wrap gap-2">
        <Submit>Update profile</Submit>
        <Button to="/user">Cancel</Button>
      </div>
    </Form>
  )
}
