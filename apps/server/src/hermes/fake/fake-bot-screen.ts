import { readFileSync } from 'node:fs'
import type { BotScreenStatus } from '@score/contract'
import type { FrameDraft } from '../../domain/watch-types.ts'

// The demo team's Bot Desktops (3.3.0): made-up pictures, drawn beforehand by scripts/fake-desktops.mjs and shown in turn,
// so the live view visibly changes. Builder's always runs; with SCORE_DEMO_SAMPLES=1 a designer's and a reviewer's do too.

const WIDTH = 960
const HEIGHT = 600
/** A frame a second, as a real desktop's; a picture stays for so many of them. */
const FRAME_MS = 1000
const FRAMES_EACH = 2

const TERMINAL = ['terminal-1', 'terminal-2', 'terminal-3', 'terminal-4', 'terminal-4']
const DESKTOPS: Record<string, readonly string[]> = { builder: TERMINAL, keeper: TERMINAL }
const DEMO_DESKTOPS: Record<string, readonly string[]> = {
  builder: TERMINAL,
  designer: ['image-editor-1', 'image-editor-2', 'image-editor-2'],
  reviewer: ['browser-1', 'browser-2'],
}

type Step = Pick<FrameDraft, 'surface' | 'payload' | 'caption'>
const ran = (cwd: string, command: string, output: string) => ({
  surface: 'terminal' as const,
  payload: { cwd, command, output, status: 'ok' as const },
})
/** The step each of those desktops stands at, so its card and its steps say what the picture shows. */
const DEMO_STEPS: Record<string, Step> = {
  builder: {
    ...ran(
      '~/activity-feed',
      'pnpm test -- pagination',
      ' ✓ keeps the order across pages\n ✓ returns 20 events a page\n ✓ last page has no cursor\n12 checks passed (1.8s)',
    ),
    caption: 'Ran the pagination checks',
  },
  designer: {
    ...ran('~/activity-feed/art', 'ls -l banner.png', 'banner.png  1200x630  118 KB'),
    caption: 'Saved banner.png, 1200×630',
  },
  reviewer: {
    surface: 'browser',
    payload: { url: 'http://localhost:5173/feed', title: 'Activity feed', imageUrl: null },
    caption: 'Opened the activity feed',
  },
}

const pictures = new Map<string, Buffer>()
function picture(name: string): Buffer {
  let png = pictures.get(name)
  if (!png) {
    png = readFileSync(new URL(`./desktops/${name}.png`, import.meta.url))
    pictures.set(name, png)
  }
  return png
}

// 3.17.0: the demo's takeover. Fake mode has no Hermes lease: one session at a time holds builder's screen, others see
// `human`, and input is counted, not drawn. Idle and the hard limit end it as in live mode.
const IDLE_MS = 5 * 60_000
const LIMIT_MS = 30 * 60_000
interface FakeControl {
  takeoverId: string
  owner: string
  since: number
  lastInput: number
  expiresAt: number
}
export class FakeBotTakeovers {
  private readonly controls = new Map<string, FakeControl>()
  /** Input events received per agent (tests read it). */
  readonly inputs = new Map<string, number>()
  private desktops = DESKTOPS

  /** SCORE_DEMO_SAMPLES=1: more of the team has a desktop to look at. */
  showDemoDesktops(): void {
    this.desktops = DEMO_DESKTOPS
  }

  demoStep(agentId: string): Step | undefined {
    return this.desktops === DEMO_DESKTOPS ? DEMO_STEPS[agentId] : undefined
  }

  frame(agentId: string, viewer: string | undefined, now: number) {
    const status = this.status(agentId, viewer, now)
    if (status.state !== 'running') return status
    const names = this.desktops[agentId]!
    const seq = status.frameSeq!
    return { seq, png: picture(names[Math.floor(seq / FRAMES_EACH) % names.length]!) }
  }

  status(agentId: string, viewer: string | undefined, now: number): BotScreenStatus {
    const base: BotScreenStatus = Object.hasOwn(this.desktops, agentId)
      ? {
          state: 'running',
          width: WIDTH,
          height: HEIGHT,
          frameSeq: Math.floor(now / FRAME_MS),
        }
      : { state: 'off' }
    const control = this.current(agentId, now)
    if (!control) return base
    if (control.owner !== viewer) return { state: 'human' }
    return {
      ...base,
      control: {
        takeoverId: control.takeoverId,
        since: new Date(control.since).toISOString(),
        idleExpiresAt: new Date(control.lastInput + IDLE_MS).toISOString(),
        expiresAt: new Date(control.expiresAt).toISOString(),
      },
    }
  }
  take(agentId: string, owner: string, now: number, id: string) {
    if (!Object.hasOwn(this.desktops, agentId))
      return {
        ok: false as const,
        code: 'not_running' as const,
        message: 'The screen isn’t running right now.',
      }
    if (this.current(agentId, now))
      return {
        ok: false as const,
        code: 'busy' as const,
        message: 'Someone already has control of this screen.',
      }
    const control = { takeoverId: id, owner, since: now, lastInput: now, expiresAt: now + LIMIT_MS }
    this.controls.set(agentId, control)
    return {
      ok: true as const,
      takeoverId: id,
      since: now,
      lastInput: now,
      expiresAt: control.expiresAt,
    }
  }
  input(
    agentId: string,
    owner: string,
    takeoverId: string,
    count: number,
    now: number,
  ): 'sent' | 'lost' {
    const control = this.held(agentId, owner, takeoverId, now)
    if (!control) return 'lost'
    control.lastInput = now
    this.inputs.set(agentId, (this.inputs.get(agentId) ?? 0) + count)
    return 'sent'
  }
  heartbeat(agentId: string, owner: string, takeoverId: string, now: number): boolean {
    return this.held(agentId, owner, takeoverId, now) !== undefined
  }
  handBack(agentId: string, owner: string, takeoverId: string, now: number): boolean {
    if (!this.held(agentId, owner, takeoverId, now)) return false
    this.controls.delete(agentId)
    return true
  }
  private held(agentId: string, owner: string, takeoverId: string, now: number) {
    const control = this.current(agentId, now)
    return control && control.owner === owner && control.takeoverId === takeoverId
      ? control
      : undefined
  }
  private current(agentId: string, now: number) {
    const control = this.controls.get(agentId)
    if (control && (now - control.lastInput > IDLE_MS || now >= control.expiresAt)) {
      this.controls.delete(agentId)
      return undefined
    }
    return control
  }
}
