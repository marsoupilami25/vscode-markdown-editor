// A link to a file that is open in a diff goes to this diff. See link-headings.test.js for the other links.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { file, gitFile, startExtension } = require('./helpers/extension-host')

const note = '/project/note.md'
const other = '/project/other.md'
const headingsOf = ({ posted }) => posted.filter(({ command }) => command === 'arrive').map(({ heading }) => heading)

describe('a file that is open in a diff', () => {
  /** Opens a diff of `path`, and returns its two sides. */
  const openDiff = async (host, path) => {
    const sides = []
    for (const uri of [gitFile(path, ''), file(path)]) sides.push(await host.openSide(uri, '# Title'))
    for (const side of sides) await side.send({ command: 'ready' })
    return sides
  }
  const nextTurn = () => new Promise((resolve) => setTimeout(resolve, 20))
  const setVisible = async (panels, visible) => {
    for (const panel of panels) {
      panel.visible = visible
      if (!visible) panel.active = false
      panel.onDidChangeViewState.fire({})
    }
    await nextTurn()
  }
  const start = () => {
    const host = startExtension()
    host.onStat = ({ fsPath }) => fsPath.endsWith('.md') && 1
    return host
  }
  const opened = (host) => host.executed.filter(([name]) => name.startsWith('vscode.')).map(([name, ...uris]) => [name, ...uris.slice(0, 2).map(String)])

  test('a link goes back to its diff, on the heading of the newer version', async () => {
    const host = start()
    const target = await openDiff(host, other)
    await setVisible(target, false)
    const panel = await host.open.openWith(note)
    host.onCommand = (name) => name === 'vscode.diff' && setVisible([panel], false).then(() => setVisible(target, true))
    await panel.send({ command: 'open-link', href: 'other.md#the-end' })
    assert.deepEqual(opened(host), [['vscode.diff', `git:${other}?`, `${file(other)}`]])
    assert.deepEqual(target.map(headingsOf), [[], ['the-end']])
  })

  test('a link of a diff to its own file stays there', async () => {
    const host = start()
    const sides = await openDiff(host, note)
    for (const side of sides) await side.send({ command: 'open-link', href: 'note.md#title' })
    assert.deepEqual(opened(host), [])
    assert.deepEqual(sides.map(headingsOf), [[], ['title', 'title']])
  })

  test('if it is also open alone, the link stays in a diff, or in a file', async () => {
    const host = start()
    const target = await openDiff(host, other)
    await setVisible(target, false)
    const alone = await host.open.openWith(other)
    await setVisible([alone], false)
    const source = await openDiff(host, note)
    await source[1].send({ command: 'open-link', href: 'other.md' })
    await setVisible(source, false)
    const panel = await host.open.openWith('/project/third.md')
    await panel.send({ command: 'open-link', href: 'other.md' })
    assert.deepEqual(opened(host).map(([name]) => name), ['vscode.diff', 'vscode.open'])
  })

  test('without a diff of this file, it is opened as VS Code does', async () => {
    const host = start()
    const [, modified] = await openDiff(host, note)
    await modified.send({ command: 'open-link', href: 'other.md' })
    assert.deepEqual(opened(host), [['vscode.open', `${file(other)}`]])
  })
})
