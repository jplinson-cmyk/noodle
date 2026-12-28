import { Navigate } from 'react-router'
import { useNumber } from '../../app/address.ts'
import { usePerson } from '../../app/start.ts'

/** An old address: everybody changes their own profile in the settings, and staff those of others in the administration. */
export default function EditProfile() {
  const id = useNumber('user')
  return <Navigate replace to={id === usePerson().id ? '/settings/profile' : `/admin/users/${id}`} />
}
