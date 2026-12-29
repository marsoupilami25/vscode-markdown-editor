// A link to a heading of another file, from the click to the heading that is shown. See links.test.js
// for which file is opened.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { file, startExtension } = require('./helpers/extension-host')
const { inBothModes, scrollOf, scrollTo } = require('./helpers/in-diff')
const { inEditor, options } = require('./helpers/in-editor')

const note = '/project/note.md'
const other = '/project/other.md'
const headingsOf = ({ posted }) => posted.filter(({ command }) => command === 'arrive').map(({ heading }) => heading)

test('the editor that a link opens is told the heading', async () => {
  const host = startExtension()
  host.onStat = ({ fsPath }) => fsPath === file(other).fsPath && 1
  const panel = await host.open.openWith(note)
  let opened
  host.onCommand = async (name) => {
    if (name === 'vscode.open') opened = await host.open.openWith(other)
  }
  await panel.send({ command: 'open-link', href: 'other.md#the-end' })
  assert.deepEqual(headingsOf(opened), [])
  await opened.send({ command: 'ready' })
  assert.deepEqual(headingsOf(opened), ['the-end'])
  assert.ok(opened.posted.findIndex(({ type }) => type === 'init') < opened.posted.findIndex(({ command }) => command === 'arrive'))
  // It is open now
  host.onCommand = undefined
  await panel.send({ command: 'open-link', href: 'other.md#title' })
  assert.deepEqual(headingsOf(opened), ['the-end', 'title'])
  assert.deepEqual(headingsOf(panel), [])
})

describe('in the editor', options, () => {
  const filler = Array.from({ length: 60 }, (_, i) => `text ${i}\n`).join('\n')
  const text = [
    '# Title', '', '[a](other.md#the-end)', '', '[b](my%20file.md)', '', '[c](<my file.md#x>)', '', filler,
    '## The end & more', '', filler,
  ].join('\n')
  const show = (page, heading) => page.evaluate((heading) => window.postMessage({ command: 'arrive', heading, isSameFile: false }, '*'), heading)
  /** Waits for the heading to be near the top. */
  const isShown = (page) => page.waitForFunction(() => {
    const { currentMode, [currentMode]: { element } } = window.vditor?.vditor ?? {}
    const heading = document.body.hasAttribute('data-vmd-ready') && element?.querySelector('h2')
    if (!heading) return false
    const top = heading.getBoundingClientRect().top - element.getBoundingClientRect().top
    return top >= -1 && top < 120
  })

  for (const mode of ['ir', 'wysiwyg']) {
    const init = { options: { mode } }

    test(`${mode}: a click tells where the link leads, once`, inEditor(text, async ({ page }) => {
      for (const words of ['a', 'b', 'c']) {
        await page.evaluate(([mode, words]) => {
          const { element } = window.vditor.vditor[mode]
          const link = [...element.querySelectorAll('a, .vditor-ir__link')].find((link) => link.textContent === words)
          link.click()
        }, [mode, words])
      }
      const links = await page.evaluate(() => window.sent.filter((m) => m.command === 'open-link').map((m) => m.href))
      assert.equal(links.length, 3, links.join())
      assert.equal(links[0], 'other.md#the-end')
      assert.equal(links[1], 'my%20file.md')
      assert.ok(['<my file.md#x>', 'my file.md#x', 'my%20file.md#x'].includes(links[2]), links[2])
    }, init))

    test(`${mode}: the heading is shown`, inEditor(text, async ({ page }) => {
      await show(page, 'the-end--more')
      await isShown(page)
      await show(page, 'not-there')
      await isShown(page)
    }, init))

    test(`${mode}: also while the text is loading, rather than where the user was`, inEditor(text, async ({ page, pass }) => {
      await page.evaluate(([content, mode]) => {
        window.postMessage({ command: 'update', type: 'init', theme: 'light', options: { mode }, content, scrollTop: 30 }, '*')
        window.postMessage({ command: 'arrive', heading: 'the-end--more', isSameFile: false }, '*')
      }, [text, mode])
      await isShown(page)
      // Longer than the place of the user is given again
      await pass(1500)
      await isShown(page)
    }, init))
  }
})

describe('back and forward', options, () => {
  const filler = Array.from({ length: 60 }, (_, i) => `text ${i}\n`).join('\n')
  const text = ['# Title', '', filler, '[down](#the-end) [away](other.md)', '', filler, '## The end', '', filler].join('\n')
  /** Clicks on a link, and waits for the text to stop. Returns where it was, and where it is. */
  const click = async (page, words) => page.evaluate(async (words) => {
    const { currentMode, [currentMode]: { element } } = window.vditor.vditor
    const link = [...element.querySelectorAll('a, .vditor-ir__link')].find((link) => link.textContent.includes(words))
    link.scrollIntoView({ block: 'center' })
    const before = element.scrollTop
    link.click()
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
    for (let last = -1, still = 0; still < 20; last = element.scrollTop) {
      await frame()
      still = element.scrollTop === last ? still + 1 : 0
    }
    return [before, element.scrollTop]
  }, words)
  const topIs = (page, top) => page.waitForFunction((top) => {
    const { currentMode, [currentMode]: { element } } = window.vditor.vditor
    return Math.abs(element.scrollTop - top) <= 2
  }, top)
  /** The button of the mouse. Returns whether the page kept it from the browser. */
  const press = (page, button) => page.evaluate((button) => {
    const { currentMode, [currentMode]: { element } } = window.vditor.vditor
    return ['mousedown', 'mouseup'].map((name) =>
      !element.dispatchEvent(new MouseEvent(name, { button, bubbles: true, cancelable: true })))
  }, button)
  /** Presses keys. Returns whether VS Code, which listens to the window, got them. */
  const key = (page, init) => page.evaluate((init) => {
    let isForwarded = false
    const listen = () => (isForwarded = true)
    window.addEventListener('keydown', listen, { once: true })
    const { currentMode, [currentMode]: { element } } = window.vditor.vditor
    element.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true }))
    window.removeEventListener('keydown', listen)
    return isForwarded
  }, init)
  const sent = (page) => page.evaluate(() => window.sent.filter((m) => m.command === 'navigate').map((m) => m.isBack))
  const platform = (name) => ({ beforeLoad: `Object.defineProperty(navigator, 'platform', { get: () => '${name}' })` })

  for (const mode of ['ir', 'wysiwyg']) {
    const init = { options: { mode } }

    test(`${mode}: the mouse goes back to the link, then to the other files`, inEditor(text, async ({ page }) => {
      const [before, after] = await click(page, 'down')
      assert.ok(after > before + 300, `${before} / ${after}`)
      assert.deepEqual(await press(page, 3), [true, true])
      await topIs(page, before)
      await press(page, 4)
      await topIs(page, after)
      await press(page, 3)
      await topIs(page, before)
      assert.deepEqual(await sent(page), [])
      await press(page, 3)
      assert.deepEqual(await sent(page), [true])
      await topIs(page, before)
    }, init))

    test(`${mode}: a link to another file is what comes next`, inEditor(text, async ({ page }) => {
      const [before] = await click(page, 'down')
      await press(page, 3)
      await topIs(page, before)
      await click(page, 'away')
      await press(page, 4)
      assert.deepEqual(await sent(page), [false])
    }, init))

    test(`${mode}: from a link of another file, back leaves this one`, inEditor(text, async ({ page }) => {
      await click(page, 'down')
      await page.evaluate(() => window.postMessage({ command: 'arrive', isSameFile: false }, '*'))
      await page.evaluate(() => new Promise((resolve) => setTimeout(resolve)))
      await press(page, 3)
      assert.deepEqual(await sent(page), [true])
    }, init))
  }

  for (const [name, back, forward, other] of [
    ['Win32', { code: 'ArrowLeft', altKey: true }, { code: 'ArrowRight', altKey: true }, { code: 'ArrowLeft', altKey: true, shiftKey: true }],
    ['MacIntel', { code: 'Minus', ctrlKey: true }, { code: 'Minus', ctrlKey: true, shiftKey: true }, { code: 'ArrowLeft', altKey: true }],
    ['Linux x86_64', { code: 'Minus', ctrlKey: true, altKey: true }, { code: 'Minus', ctrlKey: true, shiftKey: true }, { code: 'ArrowLeft', altKey: true }],
  ]) {
    test(`${name}: the keys of VS Code, which gets them when there is no place left`, inEditor(text, async ({ page }) => {
      const [before, after] = await click(page, 'down')
      assert.equal(await key(page, other), true, 'another key')
      assert.equal(await key(page, back), false)
      await topIs(page, before)
      assert.equal(await key(page, forward), false)
      await topIs(page, after)
      assert.equal(await key(page, forward), true)
      assert.equal(await key(page, back), false)
      assert.equal(await key(page, back), true)
    }, platform(name)))
  }

  test('in a diff, the other side follows', inBothModes(text, text.replace('text 3\n', 'text three\n'), async ({ original, modified, settle }) => {
    await scrollTo(modified, 100)
    await settle()
    const [before, after] = await click(modified.page, 'down')
    await settle()
    assert.ok(Math.abs((await scrollOf(original)) - after) <= 2)
    await press(modified.page, 3)
    await settle()
    for (const side of [modified, original]) assert.ok(Math.abs((await scrollOf(side)) - before) <= 2, `${await scrollOf(side)} / ${before}`)
  }))
})
