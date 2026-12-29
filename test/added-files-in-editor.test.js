// A file added to the text, in a real browser. See added-files.test.js for the names.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { file, startExtension } = require('./helpers/extension-host')
const { inEditor, options } = require('./helpers/in-editor')

describe('a file added to the text', options, () => {
  for (const mode of ['ir', 'wysiwyg', 'sv']) {
    const init = { options: { mode } }

    test(`${mode}: is saved with a name without spaces`, inEditor('text\n', async ({ page }) => {
      await page.evaluate(() => window.vditor.vditor.options.upload.handler([new File(['a'], 'my own file.pdf')]))
      const [name] = await page.evaluate(() => window.sent.find((m) => m.command === 'upload').files.map((f) => f.name))
      assert.match(name, /^\d{8}_\d{6}_my_own_file\.pdf$/)
    }, init))

    test(`${mode}: has a link that works, even in a folder with a space`, inEditor('text\n', async ({ page, markdown, placeCaretAfter }) => {
      await placeCaretAfter('text')
      await page.evaluate(() => window.postMessage({ command: 'uploaded', files: ['my files/a.pdf'] }, '*'))
      await page.waitForFunction(() => window.vditor.getValue().includes('a.pdf'))
      assert.match(await markdown(), /\[a\.pdf\]\(my%20files\/a\.pdf\)/)
      if (mode === 'sv') return
      // It is a link for the editor too
      assert.ok(await page.evaluate((mode) => [...window.vditor.vditor[mode].element.querySelectorAll('a, .vditor-ir__node[data-type="a"]')].some((link) => link.textContent.includes('a.pdf')), mode))
    }, init))
  }
})

test('files with almost the same name, added together, are all kept', options, inEditor('text\n', async ({ page }) => {
  const host = startExtension()
  host.onStat = ({ fsPath }) => host.writes.includes(fsPath) && 1
  const panel = await host.open.openWith('/project/note.md')
  await page.evaluate(() => window.vditor.vditor.options.upload.handler([new File(['a'], 'a (1).png'), new File(['b'], 'a [1].png')]))
  await panel.send(await page.evaluate(() => window.sent.find((m) => m.command === 'upload')))
  const ends = (paths) => paths.map((name) => name.replace(/^.*\d{8}_\d{6}_/, ''))
  assert.deepEqual(ends(host.writes), ['a_1_.png', 'a_1__2.png'])
  // The links lead to the names that were given
  assert.deepEqual(ends(panel.posted.find((m) => m.command === 'uploaded').files), ['a_1_.png', 'a_1__2.png'])
}))

describe('from the file to the click on its link', options, () => {
  for (const mode of ['ir', 'wysiwyg']) {
    for (const [how, type, property] of [['pasted', 'paste', 'clipboardData'], ['dropped', 'drop', 'dataTransfer']]) {
      test(`${mode}: ${how}`, inEditor('text\n', async ({ page, placeCaretAfter }) => {
        const host = startExtension({ config: { imageSaveFolder: 'my files' } })
        host.onStat = ({ fsPath }) => host.writes.includes(fsPath) && 1
        const panel = await host.open.openWith('/project/note.md')
        await placeCaretAfter('text')
        await page.evaluate(([mode, type, property]) => {
          const data = new DataTransfer()
          data.items.add(new File(['a'], 'my own file.pdf', { type: 'application/pdf' }))
          const Kind = type === 'paste' ? ClipboardEvent : DragEvent
          window.vditor.vditor[mode].element.dispatchEvent(new Kind(type, { [property]: data, bubbles: true, cancelable: true }))
        }, [mode, type, property])
        const sent = async (command) => {
          const message = await page.waitForFunction((command) => window.sent.find((m) => m.command === command), command)
          await panel.send(await message.jsonValue())
        }
        await sent('upload')
        const [saved] = host.writes
        assert.match(saved, /my files.\d+_\d+_my_own_file\.pdf$/)
        await page.evaluate((message) => window.postMessage(message, '*'), panel.posted.find((m) => m.command === 'uploaded'))
        const link = await page.waitForFunction((mode) => [...window.vditor.vditor[mode].element.querySelectorAll('a, .vditor-ir__link')]
          .find((link) => link.textContent.includes('my_own_file.pdf')), mode)
        await link.evaluate((link) => link.click())
        await sent('open-link')
        const [, uri] = host.executed.find(([name]) => name === 'vscode.open')
        assert.equal(uri.toString(), file(saved).toString())
      }, { options: { mode } }))
    }
  }
})
