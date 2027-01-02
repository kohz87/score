import { expect, test } from '@playwright/test'
import { frameIt, inner, upload, withScripts } from './page-reach-helpers.ts'

// Decision 284: a page of a reply runs without a press. Until somebody presses in it, it neither takes the keyboard nor scrolls
// what is around it. The guard in the page does that (http/page-guard.ts); what it can't stop is undone by the chat
// (score-drawn.spec.ts).

test.use({ channel: 'chromium' })

const PAGE =
  '<!doctype html><input id="i" autofocus><label id="l" for="i">l</label><dialog id="d"><input></dialog>' +
  '<svg tabindex="0" id="v"></svg><p id="pop" popover><input autofocus></p>' +
  '<div style="height:3000px"></div><a id="end" tabindex="0">end</a>'
const WAYS: Record<string, string> = {
  scrollIntoView: 'end.scrollIntoView()',
  'scrollIntoView(false)': 'end.scrollIntoView(false)',
  'scrollIntoView, slowly': 'end.scrollIntoView({ behavior: "smooth", block: "center" })',
  scrollIntoViewIfNeeded: 'end.scrollIntoViewIfNeeded()',
  'focus()': 'i.focus()',
  'focus() of a drawing': 'v.focus()',
  'focus() of the window': 'focus()',
  'select()': 'i.select()',
  'a label': 'l.click()',
  'showModal()': 'd.open || d.showModal()',
  'show()': 'd.show(); d.close()',
  'showPopover()': 'pop.showPopover()',
  'find()': 'window.find("end")',
  'execCommand()':
    'document.execCommand("selectAll"); document.execCommand("findString", false, "end")',
  autofocus:
    'const n = document.createElement("input"); n.autofocus = true; document.body.append(n)',
}

test('a page that nobody pressed in takes no key and scrolls nothing around it', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await page.goto('/')
  const field = '<input id="own"><div id="box" style="height:300px;overflow:auto"><p style="height:250px"></p><div id="hold"></div><p style="height:2000px"></p></div>' // prettier-ignore
  await page.evaluate((html) => (document.body.innerHTML = html), field)
  const wrong: string[] = []
  for (const [way, code] of Object.entries(WAYS)) {
    const html = `${PAGE}<script>setInterval(() => { ${code} }, 50)</script>`
    const src = withScripts(await upload(page, html))
    await page.evaluate(() => document.querySelector('#hold')!.replaceChildren())
    await page.evaluate(() => (document.querySelector('#box')!.scrollTop = 0))
    await page.locator('#own').fill('')
    await page.locator('#own').click()
    await frameIt(page, src, '#hold')
    // Not looked into before: what a test asks of a frame counts as a press in it.
    await page.waitForTimeout(700)
    await page.keyboard.type('abc')
    const top = await page.evaluate(() => document.querySelector('#box')!.scrollTop)
    await expect(inner(page).locator('#i')).toBeAttached()
    if ((await page.locator('#own').inputValue()) !== 'abc' || top !== 0) wrong.push(way)
  }
  expect(wrong).toEqual([])
})

test('after a press in it the page works as any other', async ({ page }) => {
  await page.goto('/')
  await frameIt(page, withScripts(await upload(page, `${PAGE}<button id="b" onclick="i.focus()">Write</button><script>document.body.prepend(b)</script>`))) // prettier-ignore
  await inner(page).locator('#b').click()
  await page.keyboard.type('abc')
  await expect(inner(page).locator('#i')).toHaveValue('abc')
})
