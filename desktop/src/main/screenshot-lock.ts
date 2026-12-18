/**
 * Wrap an async function so only one call runs at a time. The busy flag is set
 * synchronously on entry, before the first await, so two calls made back to
 * back cannot both get in; it is cleared on every way out, a throw included.
 *
 * @param run the function to guard
 * @param whenBusy what a call gets back while another one is still running
 */
export function exclusive<TArgs extends unknown[], TResult>(
  run: (...args: TArgs) => Promise<TResult>,
  whenBusy: () => TResult,
): (...args: TArgs) => Promise<TResult> {
  let busy = false

  return async (...args: TArgs): Promise<TResult> => {
    if (busy) return whenBusy()
    busy = true
    try {
      return await run(...args)
    } finally {
      busy = false
    }
  }
}
