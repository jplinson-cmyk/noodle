import { queryClient } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { toast } from '../../ui/index.ts'

/** For a button that works at once. What was done, or what went wrong, comes as a short message. */
export const act = <Input, Result = unknown>(done: string | ((input: Input, result: Result) => string)) => ({
  ...told,
  onSuccess: (result: Result, input: Input) => {
    toast(typeof done === 'string' ? done : done(input, result), 'success')
    // The button waits until the page shows what it did.
    return queryClient.refetchQueries({ type: 'active' }, { cancelRefetch: false })
  },
})
