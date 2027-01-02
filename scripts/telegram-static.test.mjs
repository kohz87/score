// RT.U5-2, invariants U5-2e and U5-2g: who can reach the person's Telegram bot, and which file knows Telegram's address and
// has the token. It reads every import and text of the server, comments left out.
import { readdirSync, readFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import ts from 'typescript'
import { expect, test } from 'vitest'

const ROOT = 'apps/server/src'
const API = `${ROOT}/telegram/api.ts`
const files = readdirSync(ROOT, { recursive: true })
  .filter((name) => /\.ts$/.test(name))
  .map((name) => join(ROOT, name).split(sep).join('/'))

function textsOf(path) {
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
  const imports = []
  const texts = []
  const visit = (node) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
      const { parent } = node
      const names = ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)
      if (names || /^\.{1,2}\//.test(node.text))
        imports.push(join(path, '..', node.text).split(sep).join('/'))
      else texts.push(node.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return { imports, texts }
}
const read = new Map(files.map((path) => [path, textsOf(path)]))
const naming = (isIt) => files.filter((path) => isIt(read.get(path))).sort()
const outside = (path) => !path.startsWith(`${ROOT}/telegram/`)

test('nothing but the card’s routes and the app that joins them reaches the bot', () => {
  expect(files.length).toBeGreaterThan(500)
  const reach = naming(({ imports }) => imports.some((one) => one.startsWith(`${ROOT}/telegram/`)))
  expect(reach.filter(outside)).toEqual([
    // The type of what the app carries.
    `${ROOT}/app-options.ts`,
    // The rule of the phone app for commands (decision 274): it asks the strict rule, and nothing that speaks to the bot.
    `${ROOT}/app-phone-commands.ts`,
    // What the phone app may be sent (decision 284): it asks whether a file holds a key, and nothing that speaks to the bot.
    `${ROOT}/app-phone-files.ts`,
    `${ROOT}/app-telegram.ts`,
    `${ROOT}/http/telegram.ts`,
  ])
  const rule = read.get(`${ROOT}/app-phone-commands.ts`).imports
  expect(rule.filter((one) => !outside(one))).toEqual(
    ['approval-text', 'plain-command'].map((one) => `${ROOT}/telegram/${one}.ts`),
  )
  const sent = read.get(`${ROOT}/app-phone-files.ts`).imports
  expect(sent.filter((one) => !outside(one))).toEqual([`${ROOT}/telegram/files.ts`])
  const joined = naming(({ imports }) =>
    imports.some((one) => [`${ROOT}/app-telegram.ts`, `${ROOT}/http/telegram.ts`].includes(one)),
  )
  expect(joined).toEqual([`${ROOT}/app-telegram.ts`, `${ROOT}/app.ts`])
})

test('the tables of the bot are named in its own folder only', () => {
  expect(
    naming(({ texts }) => texts.some((text) => /\btelegram_[a-z]+\b/.test(text))).filter(outside),
  ).toEqual([])
})

test('one file knows the address and the token, and it goes through the pinned fetch', () => {
  const address = naming(({ texts }) => texts.some((text) => text.includes('api.telegram.org')))
  // The made-up Telegram answers for that name and opens no connection.
  expect(address).toEqual([`${ROOT}/fake/telegram.ts`, API])
  for (const path of files.filter((one) => !outside(one) && one !== API))
    expect(readFileSync(path, 'utf8'), path).not.toMatch(/\bfetch\(|\bnode:(?:https?|net|tls)\b/)
  expect(read.get(API).imports).toContain(`${ROOT}/net/pinned-fetch.ts`)
  expect(read.get(`${ROOT}/fake/telegram.ts`).imports).not.toContain(`${ROOT}/net/pinned-fetch.ts`)
})

test('no way of parsing an agent’s text is ever asked for', () => {
  expect(naming(({ texts }) => texts.some((text) => text.includes('parse_mode')))).toEqual([])
  expect(readFileSync(API, 'utf8')).not.toMatch(/parse_mode/)
})
