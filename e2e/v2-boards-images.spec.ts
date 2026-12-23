import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { compareBoardLayers, type Board } from '../packages/contract/src/index.ts'
import { newBoard, onServer, pngOf, web, windowOn } from './boards-windows.ts'
import { pair } from './pair.ts'
import { makeWorker } from './score-worker.ts'

// RT.U2-8: images on the real server of fake mode, with the browser's own clipboard, dragged files and pictures.

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const item = (page: Page, text: string) =>
  page.locator('[data-board-item]').filter({ hasText: text })
const canvasOf = (page: Page) => page.getByRole('application', { name: 'Board' })
const said = (page: Page) => page.locator('.bold-sr-only[role=status]').filter({ hasText: /./ })
const RED: [number, number, number] = [200, 40, 40]
const BLUE: [number, number, number] = [30, 60, 200]

/** The picture lies on the clipboard, as after a screenshot. */
async function copyPicture(page: Page, bytes: Buffer) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))
    const picture = new Blob([bytes], { type: 'image/png' })
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': picture })])
  }, bytes.toString('base64'))
}
/** Files from the computer's own windows, dropped at this place. */
async function dropFiles(page: Page, files: string[], x: number, y: number) {
  const browser = await page.context().newCDPSession(page)
  for (const type of ['dragEnter', 'dragOver', 'drop'] as const)
    await browser.send('Input.dispatchDragEvent', {
      ...{ type, x, y, data: { items: [], files, dragOperationsMask: 1 } },
    })
}
const shown = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-board-item]')]
      .sort((a, b) => Number(a.style.zIndex) - Number(b.style.zIndex))
      .map((card) => ({
        ...{ id: card.dataset.boardItem!, kind: card.dataset.kind! },
        place: ['left', 'top', 'width', 'height'].map((side) =>
          parseFloat(card.style.getPropertyValue(side)),
        ),
        text: card.querySelector('.board-text, .board-image-name')!.textContent,
        // Drawn, not only asked for.
        picture: card.querySelector('img')?.naturalWidth ?? null,
      })),
  )
const asShown = ({ items }: Board) =>
  [...items].sort(compareBoardLayers).map(({ id, kind, x, y, w, h, text, image }) => ({
    ...{ id, kind, place: [x, y, w, h], text, picture: image?.w ?? null },
  }))

test('one window pastes, the other drops files and an agent draws at the same moment: all have the same board and see the pictures', async ({
  browser,
  baseURL,
  page,
}, info) => {
  test.setTimeout(90_000)
  const agent = await makeWorker(page, false)
  const allowed = await page.request.put(`/api/agents/${agent}/mcp`, {
    headers: web,
    data: { enabled: true, writesEnabled: true },
  })
  expect(allowed.ok(), await allowed.text()).toBe(true)
  const board = await newBoard(page, 'With pictures')
  const [first, second] = await Promise.all([
    windowOn(browser, baseURL!, board),
    windowOn(browser, baseURL!, board),
  ])
  const files = ['floor plan.png', 'logo.png'].map((name) => info.outputPath(name))
  await writeFile(files[0]!, pngOf(1_200, 800, BLUE))
  await writeFile(files[1]!, pngOf(300, 100, RED))
  await copyPicture(first, pngOf(1_600, 900, RED))

  const which = first.getByRole('combobox', { name: 'Which agent' })
  await expect(async () => {
    if (await which.isVisible()) await which.selectOption(agent, { timeout: 1_000 })
    await expect(button(first, `Ask Worker ${agent.slice(-4)}`)).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 20_000 })
  await first.getByRole('textbox', { name: 'What to draw' }).fill('[fake:draw]')
  await button(first, `Ask Worker ${agent.slice(-4)}`).click()
  const area = (await canvasOf(first).boundingBox())!
  await canvasOf(first).focus()
  await first.mouse.move(area.x + 300, area.y + 500)
  await Promise.all([
    first.keyboard.press('Control+v'),
    dropFiles(second, files, area.x + 700, area.y + 300),
  ])
  await expect(item(first, 'Plan 2.5')).toBeVisible({ timeout: 30_000 })
  await expect.poll(async () => (await onServer(page, board)).items.length).toBe(6)
  const { items } = await onServer(page, board)
  const of = (text: string) => items.find((one) => one.text === text)!
  // Around the pointer, 480 wide; the dropped ones side by side, the small one in its own size.
  expect(of('Image')).toMatchObject({ x: 60, y: 365, w: 480, h: 270, image: { w: 1_600, h: 900 } })
  expect(of('floor plan')).toMatchObject({ w: 480, h: 320 })
  expect(of('logo')).toMatchObject({ x: of('floor plan').x + 500, y: of('floor plan').y, w: 300 })

  // One makes it larger while the other moves it and a third thing is renamed: each act stays.
  await item(first, 'Image').click()
  const grip = (await first.locator('.board-grip-dot').first().boundingBox())!
  const [x, y] = [grip.x + grip.width / 2, grip.y + grip.height / 2]
  await first.mouse.move(x, y)
  await first.mouse.down()
  await first.mouse.move(x + 80, y + 45, { steps: 4 })
  const image = (await item(second, 'Image').boundingBox())!
  await second.mouse.move(image.x + 50, image.y + 50)
  await second.mouse.down()
  await second.mouse.move(image.x + 60, image.y + 30, { steps: 4 })
  await Promise.all([first.mouse.up(), second.mouse.up()])
  await item(second, 'logo').dblclick()
  await second.getByRole('textbox', { name: 'Name of the image' }).fill('Our mark')
  await second.keyboard.press('Tab')
  await expect(async () => {
    const server = asShown(await onServer(page, board))
    expect(server).toContainEqual(
      expect.objectContaining({ text: 'Image', place: [70, 345, 560, 315] }),
    )
    expect(server).toContainEqual(expect.objectContaining({ text: 'Our mark', picture: 300 }))
    expect(await shown(first)).toEqual(server)
    expect(await shown(second)).toEqual(server)
  }).toPass({ timeout: 20_000 })

  // Undo in the first window: its size, then nothing of the other's move.
  await button(first, 'Undo').click()
  await expect
    .poll(async () => (await onServer(page, board)).items.find(({ text }) => text === 'Image'))
    .toMatchObject({ x: 70, y: 345, w: 480, h: 270 })
  await Promise.all([first.context().close(), second.context().close()])
})

test('cards with an image go to another board by Control C and V, and one Undo takes them back', async ({
  page,
}) => {
  await pair(page, 'score-agent')
  const [from, to] = [await newBoard(page, 'From here'), await newBoard(page, 'To there')]
  await page.goto(`/b/boards/${from}`)
  const chooser = page.waitForEvent('filechooser')
  await button(page, '+ Image').click()
  await (
    await chooser
  ).setFiles({ name: 'plan.png', mimeType: 'image/png', buffer: pngOf(400, 300, BLUE) })
  await expect(item(page, 'plan')).toBeVisible()
  await button(page, '+ Sticky').click()
  await canvasOf(page).focus()
  await page.keyboard.press('c')
  await expect(async () => {
    await page.keyboard.press('Tab')
    await expect(said(page)).toHaveText(/^Image, plan, by you/, { timeout: 200 })
  }).toPass()
  await page.keyboard.press('Enter')
  await expect(page.locator('.board-lines > line')).toHaveCount(1)
  await page.keyboard.press('Control+a')
  await expect(said(page)).toHaveText('2 cards chosen.')
  await page.keyboard.press('Control+c')
  await expect(said(page)).toHaveText('2 cards copied.')
  await expect.poll(async () => (await onServer(page, from)).links.length).toBe(1)

  await page.goto(`/b/boards/${to}`)
  await expect(page.getByText(/^Nothing here yet/)).toBeVisible()
  await canvasOf(page).focus()
  await page.keyboard.press('Control+v')
  await expect(page.locator('[data-board-item]')).toHaveCount(2)
  await expect(page.locator('.board-lines > line')).toHaveCount(1)
  await expect
    .poll(async () => (await shown(page)).map(({ text, picture }) => [text, picture]))
    .toEqual(expect.arrayContaining([['plan', 400]]))
  const a = await onServer(page, from)
  const looks = ({ items }: Board) => items.map(({ kind, w, h, text, image }) => JSON.stringify([kind, w, h, text, image])).sort() // prettier-ignore
  // The page shows its cards before the server has them.
  await expect.poll(async () => looks(await onServer(page, to))).toEqual(looks(a))
  await page.keyboard.press('Control+z')
  await expect(page.locator('[data-board-item]')).toHaveCount(0)
  await expect.poll(async () => (await onServer(page, to)).items.length).toBe(0)

  // Text is a sticky; in the field of a card it is text.
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.evaluate(() => navigator.clipboard.writeText('Call the printer'))
  await page.keyboard.press('Control+v')
  await expect(item(page, 'Call the printer')).toBeVisible()
  await page.keyboard.press('Enter')
  await page.keyboard.press('End')
  await page.keyboard.press('Control+v')
  await page.keyboard.press('Tab')
  await expect(item(page, 'Call the printerCall the printer')).toBeVisible()
  await expect(page.locator('[data-board-item]')).toHaveCount(1)
})

test('an exported SVG and PNG hold the picture itself', async ({ page }) => {
  await pair(page, 'score-agent')
  const board = await newBoard(page, 'Pictures')
  const stored = await page.request.post('/api/media', {
    headers: web,
    multipart: {
      file: { name: 'a.png', mimeType: 'image/png', buffer: pngOf(200, 100, RED) },
    },
  })
  const { mediaId } = (await stored.json()) as { mediaId: string }
  const image = { mediaId, w: 200, h: 100 }
  const card = { id: randomUUID(), kind: 'image', x: 40, y: 40, w: 200, h: 100 }
  const added = await page.request.post(`/api/boards/${board}/changes`, {
    headers: web,
    data: {
      changes: [
        {
          changeId: randomUUID(),
          change: { type: 'add', item: { ...card, colour: '#2a2f39', text: 'The mark', image } },
        },
      ],
    },
  })
  expect(added.ok(), await added.text()).toBe(true)
  await page.goto(`/b/boards/${board}`)
  await expect(item(page, 'The mark')).toBeVisible()
  await button(page, 'Export').click()
  const dialog = page.getByRole('dialog', { name: 'Export board' })
  await expect(dialog.getByLabel('Mermaid')).toHaveValue('flowchart LR\n  n1["The mark"]')
  const save = async (name: string) => {
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      dialog.getByRole('button', { name }).click(),
    ])
    return readFile(await file.path())
  }
  const svg = (await save('Download SVG')).toString()
  expect(svg.match(/href="[^"]{0,30}/g)).toEqual(['href="data:image/png;base64,iVBORw0K'])
  expect(svg).not.toContain('/api/')
  const png = await save('Download PNG')
  await expect(dialog.getByRole('status')).toHaveText('The PNG is in your downloads.')
  // The picture begins 40 from the edge, and everything is drawn twice as large.
  const colours = await page.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))
    const read = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
    const canvas = new OffscreenCanvas(read.width, read.height)
    const pen = canvas.getContext('2d')!
    pen.drawImage(read, 0, 0)
    const at = (x: number, y: number) => [...pen.getImageData(x * 2, y * 2, 1, 1).data].slice(0, 3)
    return {
      size: [read.width, read.height],
      inside: at(60, 60),
      corner: at(230, 130),
      out: at(20, 20),
    }
  }, png.toString('base64'))
  expect(colours).toEqual({
    ...{ size: [560, 360], inside: RED, corner: [55, 215, 215], out: [255, 255, 255] },
  })
})
