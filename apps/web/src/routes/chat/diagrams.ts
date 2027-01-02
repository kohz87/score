import { heavySvg, namesOutside } from '@score/contract'
import { queryOptions } from '@tanstack/react-query'
import libraryUrl from 'mermaid/dist/mermaid.min.js?url'

// Mermaid diagrams as pictures (decision 284). Mermaid runs in a closed frame that reaches nothing (http/diagram-frame.ts), one
// diagram after the other; Score's page has only its address until the first one comes near. What comes back is text from
// a place where words of an agent were read: it is only ever shown as a picture.

export type Diagram = { svg: string; width: number; height: number }
/** `outside`: its picture would ask for another address once it is a file. `broken`: Mermaid itself couldn't be had or ended. */
export type DiagramFailure = 'mistake' | 'large' | 'slow' | 'outside' | 'broken'
export class DiagramError extends Error {
  readonly why: DiagramFailure
  constructor(why: DiagramFailure) {
    super(why)
    this.why = why
  }
}
type Answer = { n: number } & (Diagram | { why: DiagramFailure })
type Maker = { ask(text: string, dark: boolean): Promise<Answer>; end(): void }

/** The frame ends a diagram itself after 10 s; it can hang only with a page of the chat, and then it is made anew. */
const MOST_MS = 15_000
const IDLE_MS = 60_000
const SVG_LONGEST = 2_000_000

async function newMaker(): Promise<Maker> {
  const library = await fetch(libraryUrl).then((answer) =>
    answer.ok ? answer.text() : Promise.reject(new DiagramError('broken')),
  )
  const frame = document.createElement('iframe')
  frame.hidden = true
  frame.title = 'Diagrams'
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.src = '/api/diagram-frame'
  const { port1: port, port2: theirs } = new MessageChannel()
  const end = () => {
    port.close()
    frame.remove()
  }
  const isThere = new Promise((done) => frame.addEventListener('load', done, { once: true }))
  document.body.append(frame)
  await within(isThere, end)
  // Its origin is none that could be named; only the window itself says who gets it.
  frame.contentWindow?.postMessage(library, '*', [theirs])
  let n = 0
  return {
    end,
    ask: (text, dark) => {
      const mine = ++n
      const answer = new Promise<Answer>((done) => {
        port.onmessage = ({ data }: MessageEvent<Answer>) => data.n === mine && done(data)
      })
      port.postMessage({ n: mine, text, dark })
      return within(answer, end)
    },
  }
}
function within<T>(what: Promise<T>, late: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const over = new Promise<never>((_, fail) => {
    timer = setTimeout(() => {
      late()
      fail(new DiagramError('slow'))
    }, MOST_MS)
  })
  return Promise.race([what, over]).finally(() => clearTimeout(timer))
}

const isDiagram = (answer: object): answer is Diagram =>
  'svg' in answer &&
  typeof answer.svg === 'string' &&
  answer.svg.startsWith('<svg') &&
  answer.svg.length <= SVG_LONGEST &&
  ['width', 'height'].every((side) => {
    const size = (answer as Record<string, unknown>)[side]
    return typeof size === 'number' && size > 0 && size < 1e6
  })

let maker: Promise<Maker> | null = null
let idle: ReturnType<typeof setTimeout> | undefined
let before: Promise<unknown> = Promise.resolve()
function letGo() {
  void maker?.then(({ end }) => end()).catch(() => {})
  maker = null
}
async function make(text: string, dark: boolean): Promise<Diagram> {
  clearTimeout(idle)
  try {
    const answer = await (await (maker ??= newMaker())).ask(text, dark)
    if (isDiagram(answer)) {
      const { svg, width, height } = answer
      if (heavySvg(svg)) throw new DiagramError('large')
      if (namesOutside(svg)) throw new DiagramError('outside')
      return { svg, width, height }
    }
    throw new DiagramError('why' in answer ? answer.why : 'broken')
  } catch (error) {
    const known = error instanceof DiagramError ? error : new DiagramError('broken')
    if (known.why === 'slow' || known.why === 'broken') letGo()
    throw known
  } finally {
    clearTimeout(idle)
    idle = setTimeout(letGo, IDLE_MS)
  }
}
/** One after the other, in the order they were asked for. */
function drawDiagram(text: string, dark: boolean, signal: AbortSignal): Promise<Diagram> {
  const mine = before.then(() => {
    signal.throwIfAborted()
    return make(text, dark)
  })
  before = mine.catch(() => {})
  return mine
}

export const diagramQuery = (text: string, dark: boolean) =>
  queryOptions({
    queryKey: ['chat', 'diagram', dark, text],
    queryFn: ({ signal }) => drawDiagram(text, dark, signal),
    ...{ staleTime: Infinity, gcTime: 5 * 60_000, retry: false, refetchOnWindowFocus: false },
  })

export const svgPicture = (svg: string) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.toWellFormed())}`
