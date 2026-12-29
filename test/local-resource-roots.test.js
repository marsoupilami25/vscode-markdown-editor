// The webview may only load local files from the folders the editor needs (#132).
const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const { startExtension, isInside } = require('./helpers/extension-host')

const defaultDocument = '/project/docs/note.md'
const entryPoints = ['explorerMenu', 'shortcut', 'openWith']

// Never needed by the editor, whatever the settings are.
const alwaysBlocked = [
  '/etc/passwd',
  '/home/user/.ssh/id_rsa',
  '/extension/package.json',
]

/** Checks which files the webview may load, for each way to open the editor. */
const check = ({ allowed, blocked, document = defaultDocument, ...options }) => (t) =>
  Promise.all(
    entryPoints.map((entryPoint) =>
      t.test(entryPoint, async () => {
        const host = startExtension({ ...options, activeFile: document })
        const panel = await host.open[entryPoint](document)
        const roots = panel.webview.options.localResourceRoots.map((uri) => uri.fsPath)
        const canLoad = (file) =>
          roots.some((root) => isInside(root, path.resolve(file)))

        for (const file of ['/extension/media/dist/main.js', ...allowed]) {
          assert.ok(canLoad(file), `${file} should load, roots: ${roots}`)
        }
        for (const file of [...alwaysBlocked, ...blocked]) {
          assert.ok(!canLoad(file), `${file} should be blocked, roots: ${roots}`)
        }
      })
    )
  )

const outsideWorkspace = (imageSaveFolder) =>
  check({
    workspaceFolders: ['/project'],
    workspaceConfig: { imageSaveFolder },
    allowed: ['/project/docs/a.png', '/project/images/a.png'],
    blocked: ['/other/a.png', '/home/user/a.png'],
  })

// The folder has the name of the file, without its extension unless only dots and spaces are left
const namedAfterFile = (fileName, folderName) =>
  check({
    document: `/project/docs/${fileName}`,
    config: { imageSaveFolder: '/home/user/Pictures/${fileBasenameNoExtension}' },
    allowed: [`/home/user/Pictures/${folderName}/a.png`],
    blocked: ['/home/user/a.png', '/home/user/Pictures/a.png', '/home/user/Pictures/other/a.png'],
  })

// The names are written out in full: VS Code's Testing view reads them from the source.
test('a file opened without a workspace', check({
  allowed: ['/project/docs/a.png', '/project/docs/assets/a.png'],
  blocked: ['/project/images/a.png', '/project/docs-private/a.png'],
}))

test('a file inside a workspace', check({
  workspaceFolders: ['/project', '/shared'],
  allowed: ['/project/docs/a.png', '/project/images/a.png', '/shared/a.png'],
  blocked: ['/other/a.png'],
}))

test('a file outside the workspace', check({
  workspaceFolders: ['/elsewhere'],
  allowed: ['/project/docs/a.png', '/elsewhere/a.png'],
  blocked: ['/project/images/a.png'],
}))

test('a custom image save folder', check({
  config: { imageSaveFolder: '../images' },
  allowed: ['/project/images/a.png'],
  blocked: ['/project/other/a.png'],
}))

test('an image save folder set by the project, inside the workspace', check({
  workspaceFolders: ['/project'],
  workspaceConfig: { imageSaveFolder: '../images' },
  allowed: ['/project/images/a.png'],
  blocked: ['/other/a.png'],
}))
test('an image save folder set by the project, outside the workspace: /', outsideWorkspace('/'))
test('an image save folder set by the project, outside the workspace: ../../..', outsideWorkspace('../../..'))
test('an image save folder set by the project, outside the workspace: /home/user', outsideWorkspace('/home/user'))
test('an image save folder set by the project, outside the workspace: ${projectRoot}/..', outsideWorkspace('${projectRoot}/..'))

test('a user image save folder overridden by the project', check({
  workspaceFolders: ['/project'],
  config: { imageSaveFolder: '/photos' },
  workspaceConfig: { imageSaveFolder: '/home/user' },
  allowed: ['/project/docs/a.png', '/photos/a.png'],
  blocked: ['/home/user/a.png'],
}))

test('an image save folder that resolves to the disk root', check({
  config: { imageSaveFolder: '${projectRoot}/' },
  allowed: ['/project/docs/a.png'],
  blocked: ['/other/a.png'],
}))

test('additional folders, ignoring relative paths', check({
  config: { additionalResourceFolders: [path.resolve('/photos'), 'relative'] },
  allowed: ['/photos/a.png'],
  blocked: [path.resolve('relative', 'a.png')],
}))

test('an image save folder named after the file', namedAfterFile('note.md', 'note'))
// Names that `.`, `..`, the `$` patterns of String.replace or a variable could change
test('an image save folder named after the file ..md', namedAfterFile('..md', '..md'))
test('an image save folder named after the file ...md', namedAfterFile('...md', '...md'))
test('an image save folder named after the file .. .md', namedAfterFile('.. .md', '.. .md'))
test('an image save folder named after the file $\'.md', namedAfterFile("$'.md", "$'"))
test('an image save folder named after the file ..$\'.md', namedAfterFile("..$'.md", "..$'"))
test('an image save folder named after the file $&.md', namedAfterFile('$&.md', '$&'))
test('an image save folder named after the file a$$b.md', namedAfterFile('a$$b.md', 'a$$b'))
test('an image save folder named after the file ${dir}.md', namedAfterFile('${dir}.md', '${dir}'))

test('an image save folder next to a folder with a special name', check({
  document: '/project/$$/note.md',
  config: { imageSaveFolder: '${dir}-images' },
  allowed: ['/project/$$/a.png', '/project/$$-images/a.png'],
  blocked: ['/project/$-images/a.png'],
}))

test('an image save folder in a workspace with a special name', check({
  document: '/work/$$/note.md',
  workspaceFolders: ['/work/$$'],
  config: { imageSaveFolder: '${projectRoot}-images' },
  allowed: ['/work/$$-images/a.png'],
  blocked: ['/work/$-images/a.png'],
}))
