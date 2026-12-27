// A reporter for the test runner of Node: one line of JSON for each test. Used by run-tests.mjs.
import { inspect } from 'node:util'

export default async function* (source) {
  /** The groups and tests that contain the current one, then itself */
  const names = []
  for await (const { type, data } of source) {
    if (type === 'test:stderr') process.stderr.write(data.message)
    // As soon as a test ends, but several times for some of them, and without their parents
    if (type === 'test:complete') yield '{"isAlive":true}\n'
    // The others are told once, in the order of the file
    if (type === 'test:start') names.splice(data.nesting, Infinity, data.name)
    if (type !== 'test:pass' && type !== 'test:fail') continue
    names.splice(data.nesting, Infinity, data.name)
    const { error, type: kind } = data.details
    const passed = type === 'test:pass'
    const cause = error?.cause ?? error
    yield JSON.stringify({
      name: names.join(' > '),
      line: data.line,
      passed,
      skipped: data.skip !== undefined,
      // A file that fails as a whole is told as a test
      isTest: kind !== 'suite' && !(data.nesting === 0 && data.name.endsWith('.test.js')),
      // The tests inside already say why
      quiet: error?.failureType === 'subtestsFailed',
      message: passed ? undefined : String(cause?.message ?? cause).split('\n')[0],
      detail: passed ? undefined : inspect(cause),
    }) + '\n'
  }
}
