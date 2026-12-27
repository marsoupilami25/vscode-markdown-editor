// Runs the test files one by one and shows the progress, with a second try for those that fail.
// Usage: node .github/scripts/run-tests.mjs [names...], such as "undo diff-words". The names can also
// be in the TEST_FILES environment variable. Without any, all the files are run.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'

/** Time between two lines about a file that is still running */
const progressTime = 30000
/** A test cannot last that long: without any that ends, the process of the file is blocked. */
const blockedTime = Number(process.env.TEST_BLOCKED_TIME) || 180000
const folder = process.env.TEST_FOLDER || 'test'
const reporter = path.join(path.dirname(fileURLToPath(import.meta.url)), 'progress-reporter.mjs')

const all = fs.readdirSync(folder).filter((name) => name.endsWith('.test.js')).map((name) => name.slice(0, -8)).sort()
const asked = [...process.argv.slice(2), ...(process.env.TEST_FILES ?? '').split(/\s+/)].filter(Boolean)
const unknown = asked.filter((name) => !all.includes(name))
if (unknown.length || !all.length) {
  console.log(`::error::No such test file: ${unknown.join(', ') || folder}`)
  process.exit(1)
}
const names = asked.length ? [...new Set(asked)] : all

const duration = (ms) => {
  const seconds = Math.round(ms / 1000)
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, '0')} s`
}
/** For the commands of GitHub, which are on one line */
const escape = (text) => text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')
const annotate = (level, file, { name, line, message }) =>
  console.log(`::${level} file=${file},line=${line ?? 1}::${escape(`${name}: ${message}`)}`)

/** Runs a file, and gives what happened in it. */
const runFile = (name, place) => new Promise((resolve) => {
  const file = path.join(folder, `${name}.test.js`)
  const result = { name, file, tests: 0, skipped: 0, failures: [], time: 0 }
  const start = Date.now()
  const say = (end = '') =>
    console.log(`${place} ${name.padEnd(24)} ${String(result.tests).padStart(4)} tests  ${duration(Date.now() - start).padStart(11)}${end}`)
  const child = spawn(process.execPath, ['--test', `--test-reporter=${reporter}`, file], {
    stdio: ['ignore', 'pipe', 'inherit'],
    // Its own group, for its test process to be stopped with it
    detached: true,
  })
  const stop = () => {
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      // Already ended
    }
  }
  let isBlocked = false
  const setBlocked = () => {
    isBlocked = true
    stop()
  }
  let blocked = setTimeout(setBlocked, blockedTime)
  const progress = setInterval(() => say(', still running'), progressTime)
  const lines = readline.createInterface({ input: child.stdout })
  lines.on('line', (line) => {
    let test
    try {
      test = JSON.parse(line)
    } catch {
      return console.log(line)
    }
    clearTimeout(blocked)
    blocked = setTimeout(setBlocked, blockedTime)
    if (test.isAlive) return
    if (test.isTest) result.tests++
    if (test.skipped) result.skipped++
    if (test.passed || test.quiet) return
    result.failures.push(test)
    console.log(`  ✖ ${name} > ${test.name}: ${test.message}`)
  })
  const closed = new Promise((done) => lines.on('close', done))
  child.on('error', (error) => result.failures.push({ name, message: error.message, detail: error.stack }))
  child.on('close', async (code, signal) => {
    await closed
    clearTimeout(blocked)
    clearInterval(progress)
    result.time = Date.now() - start
    const fail = (message) => {
      result.failures.push({ name, message, detail: message })
      console.log(`  ✖ ${name}: ${message}`)
    }
    if (isBlocked) fail(`blocked: no test has ended for ${duration(blockedTime)}`)
    else if (!result.failures.length && code !== 0) fail(`ended with ${signal ?? `code ${code}`}`)
    else if (!result.failures.length && !result.tests) fail('has no test')
    say(result.failures.length ? `, ${result.failures.length} failed` : '')
    for (const { name, detail } of result.failures) {
      console.log(`::group::Details: ${name.replace(/\s+/g, ' ')}\n${detail}\n::endgroup::`)
    }
    resolve(result)
  })
  process.once('exit', stop)
  child.on('close', () => process.off('exit', stop))
})
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(1))

const runAll = async (names) => {
  const results = []
  for (const [i, name] of names.entries()) {
    const place = `[${String(i + 1).padStart(String(names.length).length)}/${names.length}]`
    results.push(await runFile(name, place))
  }
  return results
}

const start = Date.now()
const first = await runAll(names)
const failed = first.filter(({ failures }) => failures.length)
if (failed.length) console.log(`\nSecond try: ${failed.map(({ name }) => name).join(', ')}`)
const second = new Map((await runAll(failed.map(({ name }) => name))).map((result) => [result.name, result]))

console.log('')
for (const { name, file, failures } of failed) {
  const again = second.get(name).failures
  for (const failure of again) annotate('error', file, failure)
  const isAgain = (failure) => again.some(({ name }) => name === failure.name)
  for (const failure of failures) if (!isAgain(failure)) annotate('warning', file, { ...failure, message: `failed on the first try only: ${failure.message}` })
}
const last = first.map((result) => second.get(result.name) ?? result)
const sum = (get) => last.reduce((total, result) => total + get(result), 0)
const failures = sum((result) => result.failures.length)
const total = `${sum(({ tests }) => tests)} tests in ${names.length} files, ${failures} failed, ${sum(({ skipped }) => skipped)} skipped, ${failed.length} files run twice, ${duration(Date.now() - start)}`
console.log(total)

if (process.env.GITHUB_STEP_SUMMARY) {
  const rows = [...first].sort((a, b) => b.time - a.time).map((result) => {
    const again = second.get(result.name)
    const state = !again ? 'passed' : again.failures.length ? '**failed twice**' : '**passed on the second try**'
    return `| ${result.name} | ${result.tests} | ${duration(result.time)} | ${state} |`
  })
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    `### Tests\n\n${total}\n\n| File | Tests | Time (first try) | Result |\n| --- | ---: | ---: | --- |\n${rows.join('\n')}\n`)
}
process.exitCode = failures ? 1 : 0
