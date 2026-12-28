import { type UseMutationOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { failure } from '../../../../web/app/failure.ts'
import { toast } from '../../../../web/ui/index.ts'
import { trpc } from './api.ts'

/** Shows a tick at once, before the server has it, and takes it back when that fails. Several can be on their way. */
export function useTicking<Input extends { itemId: number; on: boolean }>(options: UseMutationOptions<never, any, Input>) {
  const queries = useQueryClient()
  const [waiting, setWaiting] = useState(new Map<number, boolean>())
  const mutation = useMutation({
    ...options,
    // After every change Noodle asks again for what is on the page. This only waits for that answer, so the box does not jump back in between.
    onSuccess: () => queries.invalidateQueries({ queryKey: trpc.pathKey() }, { cancelRefetch: false }),
    onError: (error) => toast(failure(error).message, 'danger'),
  })
  return {
    waiting,
    async tick(input: Input) {
      setWaiting((now) => new Map(now).set(input.itemId, input.on))
      await mutation.mutateAsync(input).catch(() => {})
      setWaiting((now) => new Map([...now].filter(([id, on]) => id !== input.itemId || on !== input.on)))
    },
  }
}
