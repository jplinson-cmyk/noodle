import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useParams, useSearchParams } from 'react-router'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { usePerson } from '../../app/start.ts'
import { Avatar, Badge, Block, Button, Icon, Load, Markdown, PageHeader, TextLink, Time } from '../../ui/index.ts'
import { Ago, courseInAddress, InCourse, Links } from './parts.tsx'

type Profile = Extract<Answer['people']['profile'], { gone: false }>

/** One person. With ?course= as a member of that course. */
export default function ProfilePage() {
  const me = usePerson().id
  const given = useNumber('user')
  const id = useParams().user === undefined ? me : given
  const query = useQuery(trpc.people.profile.queryOptions({ id, courseId: courseInAddress(useSearchParams()[0]) }))
  return (
    <Load query={query} whole>
      {(profile) =>
        profile.gone ? (
          <>
            <PageHeader title={profile.name} />
            <p className="text-muted">This account is no longer active.</p>
          </>
        ) : (
          <Person profile={profile} />
        )
      }
    </Load>
  )
}

function Person({ profile }: { profile: Profile }) {
  const { id, name, course, self, badges, reports, visits } = profile
  const inCourse = course ? `course=${course.id}` : ''
  return (
    <>
      {course && <InCourse courseId={course.id} />}
      <PageHeader
        title={name}
        icon={<Avatar name={name} picture={profile.picture} size={100} className="max-sm:size-16! max-sm:text-2xl!" />}
        actions={
          <>
            {!self && (
              <Button to={`/messages/with/${id}`} icon="chat-bubble-left">
                Message
              </Button>
            )}
            {profile.editUrl && (
              <Button to={profile.editUrl} icon="pencil-square">
                Edit profile
              </Button>
            )}
          </>
        }
      >
        {course && (
          <>
            {course.role && `${course.role}, `}
            <TextLink to={`/courses/${course.id}`}>{course.title}</TextLink>
          </>
        )}
      </PageHeader>
      {profile.description && <Markdown text={profile.description} className="mb-6" />}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4">
          <Block title="User details">
            <Details profile={profile} />
          </Block>
          <Block title="Course details">
            <Courses profile={profile} />
          </Block>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {(badges.length > 0 || self) && (
            <Block title="Badges">
              <Badges badges={badges} />
            </Block>
          )}
          <Block title="Miscellaneous">
            <Links
              links={[
                { label: 'Forum posts', url: `/user/${id}/posts${inCourse && `?${inCourse}`}` },
                { label: 'Forum discussions', url: `/user/${id}/posts?${inCourse && `${inCourse}&`}starts=1` },
              ]}
            />
          </Block>
          {reports.length > 0 && (
            <Block title="Reports">
              <Links links={reports} />
            </Block>
          )}
          {self && (
            <Block title="Privacy and policies">
              <Links
                links={[
                  { label: 'Your data', url: '/account/data' },
                  { label: 'Site policies', url: '/policies' },
                ]}
              />
            </Block>
          )}
          {visits && (
            <Block title="Login activity">
              <dl className="flex flex-col gap-3">
                <Visit label="First access to site" at={visits.first} />
                <Visit label="Last access to site" at={visits.last} />
              </dl>
            </Block>
          )}
        </div>
      </div>
    </>
  )
}

/** Nothing at all when there is nothing to say. */
const Detail = ({ label, children }: { label: string; children: ReactNode }) =>
  children ? (
    <div>
      <dt className="font-bold">{label}</dt>
      <dd className="wrap-anywhere whitespace-pre-line">{children}</dd>
    </div>
  ) : null

const Visit = ({ label, at }: { label: string; at: string | null }) => (
  <Detail label={label}>
    {at ? (
      <>
        <Time value={at} /> (<Ago value={at} never="" />)
      </>
    ) : (
      'Not recorded'
    )}
  </Detail>
)

function Details({ profile: { email, country, city, timezone, phone, webPage, interests, fields } }: { profile: Profile }) {
  if (![email, country, city, timezone, phone, webPage].some(Boolean) && interests.length + fields.length === 0) return <p className="text-muted">Nothing to show.</p>
  return (
    <dl className="flex flex-col gap-3">
      <Detail label="Email address">{email && <TextLink href={`mailto:${email}`}>{email}</TextLink>}</Detail>
      <Detail label="Country">{country}</Detail>
      <Detail label="City or town">{city}</Detail>
      <Detail label="Timezone">{timezone}</Detail>
      <Detail label="Phone">{phone}</Detail>
      <Detail label="Web page">
        {webPage && (
          <TextLink href={webPage} newTab rel="nofollow noopener noreferrer">
            {webPage}
          </TextLink>
        )}
      </Detail>
      <Detail label="Interests">
        {interests.length > 0 && (
          <span className="mt-1 flex flex-wrap gap-1.5">
            {interests.map((interest) => (
              <Badge key={interest}>{interest}</Badge>
            ))}
          </span>
        )}
      </Detail>
      {fields.map((field) => (
        <Detail key={field.label} label={field.label}>
          {field.value}
        </Detail>
      ))}
    </dl>
  )
}

function Courses({ profile: { id, courses, course } }: { profile: Profile }) {
  return (
    <>
      <h3 className="font-bold">Course profiles</h3>
      {courses.length === 0 ? (
        <p className="text-muted">No courses.</p>
      ) : (
        <ul className="mt-1 flex flex-col gap-1.5">
          {courses.map((one) => (
            <li key={one.id} className="wrap-anywhere">
              {one.id === course?.id ? <span aria-current="page">{one.title}</span> : <TextLink to={`/user/${id}?course=${one.id}`}>{one.title}</TextLink>}
            </li>
          ))}
        </ul>
      )}
      {course && (
        <>
          <h3 className="mt-3 font-bold">Roles</h3>
          <p>{course.role ?? 'None'}</p>
          <p className="mt-3">
            <TextLink to={`/user/${id}`}>Full profile</TextLink>
          </p>
        </>
      )}
    </>
  )
}

const Badges = ({ badges }: { badges: Profile['badges'] }) =>
  badges.length === 0 ? (
    <p className="text-muted">You have no badges yet</p>
  ) : (
    <ul className="grid grid-cols-3 gap-3 sm:grid-cols-4">
      {badges.map(({ hash, name, image }) => (
        <li key={hash}>
          <TextLink to={`/badges/${hash}`} className="flex flex-col items-center gap-1 text-center text-sm">
            {image ? (
              <img src={image} alt="" className="size-16 object-contain" />
            ) : (
              <span className="flex size-16 items-center justify-center rounded-full bg-accent-soft">
                <Icon name="trophy" className="size-8" />
              </span>
            )}
            <span className="wrap-anywhere">{name}</span>
          </TextLink>
        </li>
      ))}
    </ul>
  )
