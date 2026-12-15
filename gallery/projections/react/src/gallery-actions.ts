import { action } from 'storybook/actions'

// Log a public component callback without taking over its story-specific behavior.
export function withAction<Args extends unknown[], Result>(
  name: string,
  handler: (...args: Args) => Result,
): (...args: Args) => Result {
  const log = action(name)
  return (...args) => {
    log(...args)
    return handler(...args)
  }
}
