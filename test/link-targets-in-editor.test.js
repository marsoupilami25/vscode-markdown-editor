// Links and images whose target has a space, in a real browser.
// https://github.com/zaaack/vscode-markdown-editor/issues/146
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { inEditor, options } = require('./helpers/in-editor')

describe('targets with a space', options, () => {
  const press = (page) => page.evaluate(() => {
    document.querySelector('.vditor-toolbar [data-type="link"]').dispatchEvent(new Event('click', { bubbles: true, cancelable: true }))
  })
  const select = (page, words) => page.evaluate((words) => {
    const { currentMode, [currentMode]: { element } } = window.vditor.vditor
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const at = walker.currentNode.data.indexOf(words)
      if (at < 0) continue
      element.focus()
      getSelection().setBaseAndExtent(walker.currentNode, at, walker.currentNode, at + words.length)
      return
    }
  }, words)
  /** Checks the text that is saved, also after everything is converted again. */
  const saves = async ({ page, markdown, pass }, expected) => {
    await pass(1200)
    assert.equal(await markdown(), expected)
    await page.evaluate(() => window.vditor.setValue(window.vditor.getValue()))
    assert.equal(await markdown(), expected)
  }

  for (const mode of ['ir', 'wysiwyg']) {
    const init = { options: { mode } }
    const kept = '[x](<my dir/a b.txt> "a title") ![i](<my dir/a b.png>) [y](<a(b c.txt>) [z](my%20dir/c.txt)'

    test(`${mode}: they are kept when one types elsewhere`, inEditor(`start\n\n${kept}\n`, async (editor) => {
      await editor.placeCaretAfter('start')
      await editor.page.keyboard.type(' again')
      await saves(editor, `start again\n\n${kept}\n`)
    }, init))

    test(`${mode}: they are kept when one types beside`, inEditor(`start ${kept} end\n`, async (editor) => {
      await editor.placeCaretAfter('start')
      await editor.page.keyboard.type(' again')
      await saves(editor, `start again ${kept} end\n`)
    }, init))

    test(`${mode}: those of the references too`, inEditor('start [r]\n\n[r]: <my dir/a b.txt>\n', async (editor) => {
      await editor.placeCaretAfter('start')
      await editor.page.keyboard.type(' again')
      await editor.pass(1200)
      assert.match(await editor.markdown(), /^\[r\]: <my dir\/a b\.txt>$/m)
    }, init))

    test(`${mode}: a new one is written with %20`, inEditor('one two three\n', async (editor) => {
      const { page } = editor
      await select(page, 'two')
      await press(page)
      if (mode === 'ir') {
        for (let i = 0; i < 'https://'.length; i++) await page.keyboard.press('Backspace')
        await page.keyboard.type('my dir/100% a b.txt')
      } else {
        await page.evaluate(() => {
          const input = window.vditor.vditor.wysiwyg.popover.querySelectorAll('input')[1]
          input.value = 'my dir/100% a b.txt'
          input.dispatchEvent(new InputEvent('input'))
        })
      }
      await saves(editor, 'one [two](my%20dir/100%25%20a%20b.txt) three\n')
    }, init))
  }

  for (const [where, text] of [['on the left', 'here one two\n'], ['on the right', `${'word '.repeat(9)}here\n`]]) {
    test(`wysiwyg: the window of a link ${where} is shown whole while one types in it`, inEditor(text, async ({ page, pass }) => {
      await page.setViewportSize({ width: 520, height: 400 })
      await page.mouse.move(0, 0)
      await select(page, 'here')
      await press(page)
      await pass(300)
      const { inputs, isInside } = await page.evaluate(() => {
        const { popover, element } = window.vditor.vditor.wysiwyg
        const inputs = [...popover.querySelectorAll('input')]
        const isShown = (input) => {
          const { left, top, width, height } = input.getBoundingClientRect()
          return [left + 2, left + width - 2].every((x) => document.elementFromPoint(x, top + height / 2) === input)
        }
        return { inputs: inputs.map(isShown), isInside: popover.getBoundingClientRect().right <= element.getBoundingClientRect().right + 1 }
      })
      assert.deepEqual(inputs, [true, true, true])
      assert.ok(isInside)
    }, { options: { mode: 'wysiwyg' } }))
  }

  test('ir: a title can be typed after the target', inEditor('one [two](a.txt) three\n', async (editor) => {
    const { page } = editor
    await editor.placeCaretAfter('two')
    await page.evaluate(() => {
      const text = document.querySelector('.vditor-ir__marker--link').firstChild
      getSelection().collapse(text, text.length)
    })
    await page.keyboard.type(' "title"')
    await saves(editor, 'one [two](a.txt "title") three\n')
  }, { options: { mode: 'ir' } }))
})
