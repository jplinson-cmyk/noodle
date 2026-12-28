import { useMutation } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useNavigate } from 'react-router'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { failure } from '../../app/failure.ts'
import { Problem } from '../../app/problem.tsx'
import { Loading } from '../../ui/index.ts'

/** The way from a profile to the conversation with that person, which is made on first use. */
export default function WriteTo() {
  const userId = useNumber('user')
  const navigate = useNavigate()
  const { mutate, error } = useMutation(trpc.messages.write.mutationOptions())
  useEffect(() => {
    mutate({ userId }, { onSuccess: ({ id }) => navigate(`/messages/${id}`, { replace: true }) })
  }, [userId, mutate, navigate])
  // The number 0 stands for an address that is no number. That is nobody, too.
  return error ? <Problem failure={userId ? failure(error) : { status: 404, message: '', fields: {} }} /> : <Loading />
}
