import { z } from 'zod'

// Every method and event of the browser's control line that Score uses (Chrome DevTools protocol), and what of each answer
// it reads. Nothing here runs a script in a page (R6-5d, a static check); a method that isn't listed can't be sent.
// Names are from the public documentation; RT.R6-8 compares them with a recording of the real browser.

const nothing = z.object({})
/** A method: its parameters as a type, its answer as a schema. Unknown fields of an answer are dropped. */
const method =
  <P extends object>() =>
  <R extends z.ZodType>(reply: R) =>
    ({ reply }) as { reply: R; params?: P }

const node = z.object({ backendNodeId: z.number().int() })
const list = z.object({ nodes: z.array(z.unknown()) })
const view = z.object({ pageX: z.number(), pageY: z.number() })

const TargetInfo = z.object({
  targetId: z.string(),
  type: z.string(),
  url: z.string().catch(''),
})

export interface FrameTree {
  frame: { id: string; loaderId: string; url: string; securityOrigin: string }
  childFrames?: unknown[]
}
/** One level; the children are read one by one, so that a deep tree can't exhaust the stack. */
export const FrameTreeSchema: z.ZodType<FrameTree> = z.object({
  frame: z.object({
    id: z.string(),
    loaderId: z.string(),
    url: z.string(),
    securityOrigin: z.string().catch(''),
  }),
  childFrames: z.array(z.unknown()).optional(),
})

export const METHODS = {
  'Target.setAutoAttach': method<{
    autoAttach: boolean
    waitForDebuggerOnStart: boolean
    flatten: boolean
  }>()(nothing),
  'Target.getTargets': method<object>()(z.object({ targetInfos: z.array(z.unknown()) })),
  'Target.createTarget': method<{ url: 'about:blank' }>()(z.object({ targetId: z.string() })),
  'Target.closeTarget': method<{ targetId: string }>()(nothing),
  /** Lets a new page go on that was held at its start. It runs nothing of Score's. */
  'Runtime.runIfWaitingForDebugger': method<object>()(nothing),
  'Page.enable': method<object>()(nothing),
  'Page.navigate': method<{ url: string }>()(
    z.object({ loaderId: z.string().optional(), errorText: z.string().optional() }),
  ),
  'Page.navigateToHistoryEntry': method<{ entryId: number }>()(nothing),
  'Page.getNavigationHistory': method<object>()(
    z.object({
      currentIndex: z.number().int(),
      entries: z.array(
        z.object({ id: z.number().int(), url: z.string(), title: z.string().catch('') }),
      ),
    }),
  ),
  'Page.getFrameTree': method<object>()(z.object({ frameTree: FrameTreeSchema })),
  'Page.getLayoutMetrics': method<object>()(
    z.object({
      cssLayoutViewport: view.extend({ clientWidth: z.number(), clientHeight: z.number() }),
    }),
  ),
  /** The clip is counted from the start of the page. */
  'Page.captureScreenshot': method<{
    format: 'png'
    clip?: { x: number; y: number; width: number; height: number; scale: number }
  }>()(z.object({ data: z.string() })),
  'Emulation.setDeviceMetricsOverride': method<{
    width: number
    height: number
    deviceScaleFactor: 1
    mobile: false
  }>()(nothing),
  /** These two only tell what goes wrong on a page, and only on the desk of an app that is worked on. */
  'Runtime.enable': method<object>()(nothing),
  'Log.enable': method<object>()(nothing),
  'Page.handleJavaScriptDialog': method<{ accept: boolean }>()(nothing),
  /** Tells of every request a page makes. No content is kept for later. */
  'Network.enable': method<{ maxTotalBufferSize: 0; maxResourceBufferSize: 0 }>()(nothing),
  'Fetch.enable': method<{
    patterns: { urlPattern: string; resourceType: 'Document'; requestStage: 'Request' }[]
  }>()(nothing),
  'Fetch.continueRequest': method<{ requestId: string }>()(nothing),
  'Fetch.failRequest': method<{ requestId: string; errorReason: 'Aborted' }>()(nothing),
  /** Without it Chrome gives the whole tree, but refuses to look at one element again. */
  'Accessibility.enable': method<object>()(nothing),
  'Accessibility.getFullAXTree': method<{ frameId: string }>()(list),
  'Accessibility.getAXNodeAndAncestors': method<{ backendNodeId: number }>()(list),
  'DOM.describeNode': method<{ backendNodeId: number; depth: number }>()(
    z.object({ node: z.object({ attributes: z.array(z.string()).optional() }) }),
  ),
  'DOM.scrollIntoViewIfNeeded': method<{ backendNodeId: number }>()(nothing),
  'DOM.getContentQuads': method<{ backendNodeId: number }>()(
    z.object({ quads: z.array(z.array(z.number()).length(8)) }),
  ),
  /** `x` and `y` count from the start of the page, not of what is visible. */
  'DOM.getNodeForLocation': method<{ x: number; y: number }>()(node),
  'Input.dispatchMouseEvent': method<{
    type: 'mouseMoved' | 'mousePressed' | 'mouseReleased' | 'mouseWheel'
    x: number
    y: number
    button?: 'left'
    buttons?: number
    clickCount?: number
    deltaX?: number
    deltaY?: number
  }>()(nothing),
  'Input.dispatchKeyEvent': method<{
    type: 'keyDown' | 'rawKeyDown' | 'keyUp'
    key: string
    code: string
    windowsVirtualKeyCode: number
    text?: string
    /** 2 is Ctrl. */
    modifiers?: 2
    /** What the browser itself does with the key, unless the page keeps it. */
    commands?: ['selectAll']
  }>()(nothing),
  'Input.insertText': method<{ text: string }>()(nothing),
} as const

const frameOnly = z.object({ frameId: z.string() })
const words = z.string().catch('')
/** A value a page logged. An object is only named: nothing of it is asked for. */
const Logged = z
  .object({ value: z.unknown().optional(), description: z.string().optional() })
  .catch({})

export const EVENTS = {
  'Target.attachedToTarget': z.object({
    sessionId: z.string(),
    targetInfo: TargetInfo,
    waitingForDebugger: z.boolean().catch(true),
  }),
  'Target.detachedFromTarget': z.object({ sessionId: z.string() }),
  'Inspector.targetCrashed': nothing,
  'Page.windowOpen': z.object({ url: z.string() }),
  'Page.frameNavigated': z.object({
    frame: z.object({
      id: z.string(),
      parentId: z.string().optional(),
      url: z.string(),
      unreachableUrl: z.string().optional(),
    }),
  }),
  'Page.navigatedWithinDocument': frameOnly.extend({ url: z.string() }),
  'Page.frameStartedLoading': frameOnly,
  'Page.frameStoppedLoading': frameOnly,
  'Page.javascriptDialogOpening': z.object({
    type: z.string(),
    message: z.string().catch(''),
  }),
  /** Also for each step of a redirect. Its headers and what it sends are dropped here. */
  'Network.requestWillBeSent': z.object({ request: z.object({ url: z.string() }) }),
  'Network.webSocketCreated': z.object({ url: z.string() }),
  'Runtime.consoleAPICalled': z.object({ type: z.string(), args: z.array(Logged).catch([]) }),
  'Runtime.exceptionThrown': z.object({
    exceptionDetails: z.object({ text: words, exception: Logged.optional() }),
  }),
  /** Also each answer of a server that says no, and each request that got none. */
  'Log.entryAdded': z.object({
    entry: z.object({ source: words, level: words, text: words, url: words }),
  }),
  'Fetch.requestPaused': z.object({
    requestId: z.string(),
    frameId: z.string(),
    request: z.object({ url: z.string(), method: z.string().catch('') }),
    redirectedRequestId: z.string().optional(),
  }),
} as const

export type Method = keyof typeof METHODS
export type Params<M extends Method> = NonNullable<(typeof METHODS)[M]['params']>
export type Reply<M extends Method> = z.infer<(typeof METHODS)[M]['reply']>
export type EventName = keyof typeof EVENTS
export type EventParams<E extends EventName> = z.infer<(typeof EVENTS)[E]>
export const TargetInfoSchema = TargetInfo
