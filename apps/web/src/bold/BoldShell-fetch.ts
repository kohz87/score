import { jsonResponse, reportFixture } from '../test/reports-fixtures.ts'
import { agents, shellState } from './BoldShell-helpers.tsx'

/** The shell tests' stand-in for the server: canned replies, steered by `shellState`. */
export function shellFetch(input: RequestInfo | URL): Promise<Response> {
  const url = new URL(String(input), 'http://x')
  url.searchParams.delete('tz')
  if (url.pathname === '/api/session/security' && shellState.terminalFixture)
    return Promise.resolve(
      Response.json({ passwordSet: true, origins: [], ...shellState.terminalFixture }),
    )
  if (url.pathname === '/api/agents')
    return Promise.resolve(
      Response.json({ asOfSeq: 1, items: [...agents, ...shellState.extraAgents] }),
    )
  if (url.pathname === '/api/team-room' && shellState.teamRoomFixture)
    return Promise.resolve(Response.json({ asOfSeq: 1, ...(shellState.teamRoomFixture as object) }))
  if (url.pathname === '/api/approvals' && shellState.approvalFixture)
    return Promise.resolve(
      Response.json({
        asOfSeq: 1,
        items: [
          {
            id: 'approval-notes',
            origin: 'score-run',
            phase: 'human_pending',
            status: 'pending',
            actionable: true,
            linkedTo: null,
            agentId: 'builder',
            title: 'May I install a package?',
            command: 'npm install ws@8',
            cwd: '~/app',
            description: 'The notes job needs ws.',
            choices: ['once', 'deny'],
            createdAt: '2026-10-24T09:03:00.000Z',
            expiresAt: null,
            decision: null,
            delivery: 'none',
            blocking: null,
            refs: [],
          },
        ],
        nextCursor: null,
      }),
    )
  // The Needs you count reads these on every page; each answers in its own shape, so the badge stays quiet.
  if (url.pathname === '/api/team-room')
    return Promise.resolve(
      Response.json({
        asOfSeq: 1,
        room: {
          id: 'team-room',
          name: 'Team room',
          kind: 'room',
          leadAgentId: 'lead',
          members: agents.map((agent) => agent.id),
          unread: 0,
          activeAgents: [],
          channels: [],
          role: 'team',
          routing: 'exchanges',
        },
        jobs: [],
      }),
    )
  if (url.pathname === '/api/goals/started')
    return Promise.resolve(Response.json({ asOfSeq: 1, goals: [] }))
  if (url.pathname === '/api/code/asks') return Promise.resolve(Response.json({ asks: [] }))
  if (url.pathname === '/api/approvals' || url.pathname === '/api/questions')
    return Promise.resolve(Response.json({ asOfSeq: 0, items: [], nextCursor: null }))
  if (url.pathname === '/api/knowledge')
    return Promise.resolve(
      Response.json({
        vault: '/vault',
        notes: 1,
        gitAvailable: true,
        agentAccess: true,
        memoryNotes: true,
        documents: 0,
        documentBytes: 0,
        moveIssue: null,
      }),
    )
  if (url.pathname === '/api/knowledge/tree')
    return Promise.resolve(
      Response.json({
        folders: ['Decisions'],
        notes: [
          {
            path: 'Decisions/Source.md',
            title: 'Source',
            mtime: '2026-10-24T09:00:00.000Z',
            lastAuthor: 'you',
          },
        ],
        documents: [],
      }),
    )
  if (url.pathname === '/api/knowledge/notes/Decisions/Source.md')
    return Promise.resolve(
      Response.json({
        path: 'Decisions/Source.md',
        title: 'Source',
        frontmatter: {},
        body: '# Source\n\nThe source of truth.\n',
        etag: 'etag-source',
        mtime: '2026-10-24T09:00:00.000Z',
        links: [],
        backlinks: [],
        lastAuthor: 'you',
        versioned: true,
        history: 'unchanged',
      }),
    )
  if (/^\/api\/rooms\/[^/]+\/results$/.test(url.pathname))
    return Promise.resolve(Response.json({ asOfSeq: 1, jobs: [], nextCursor: null }))
  if (/^\/api\/jobs\/[^/]+\/results$/.test(url.pathname))
    return Promise.resolve(Response.json(shellState.resultsFixture))
  if (/^\/api\/jobs\/[^/]+\/workbench$/.test(url.pathname) && shellState.workbenchFixture)
    return Promise.resolve(Response.json(shellState.workbenchFixture))
  if (url.pathname === '/api/team-rooms' && shellState.runJobs.length > 0)
    return Promise.resolve(
      Response.json({
        asOfSeq: 1,
        items: [
          {
            id: 'team-room',
            name: 'Team room',
            kind: 'room',
            leadAgentId: 'lead',
            members: agents.map((agent) => agent.id),
            unread: 0,
            activeAgents: [],
            channels: [],
            role: 'team',
            routing: 'exchanges',
          },
        ],
      }),
    )
  if (url.pathname === '/api/rooms/team-room/messages' && shellState.runJobs.length > 0)
    return Promise.resolve(Response.json({ asOfSeq: 1, items: [], nextCursor: null, jobId: null }))
  if (url.pathname === '/api/rooms/team-room/jobs' && shellState.runJobs.length > 0)
    return Promise.resolve(
      Response.json({ asOfSeq: 1, items: shellState.runJobs, nextCursor: null }),
    )
  if (url.pathname === '/api/jobs')
    return Promise.resolve(
      Response.json({ asOfSeq: 1, rooms: ['team-room'], items: shellState.runJobs }),
    )
  if (url.pathname === '/api/orchestrations')
    return Promise.resolve(Response.json({ asOfSeq: 1, items: shellState.runSummaries }))
  if (url.pathname === '/api/workflow-runs')
    return Promise.resolve(Response.json({ asOfSeq: 1, items: [] }))
  if (url.pathname === '/api/orchestrations/fence')
    return Promise.resolve(
      Response.json({
        fenced: false,
        reason: null,
        untrustedHistory: false,
        revision: 1,
        since: null,
        items: [],
        journal: { ok: true, entries: 0, bytes: 0, sizeAlarm: false },
      }),
    )
  if (url.pathname === '/api/rooms/team-room/messages' && shellState.approvalFixture)
    return Promise.resolve(
      Response.json({
        asOfSeq: 1,
        items: [
          {
            id: 'approval:approval-notes',
            roomId: 'team-room',
            jobId: 'job-notes',
            author: { kind: 'agent', agentId: 'builder' },
            to: [],
            parts: [{ kind: 'approval', approvalId: 'approval-notes' }],
            createdAt: '2026-10-24T09:03:00.000Z',
            streaming: false,
            refs: [],
          },
        ],
        nextCursor: null,
        jobId: 'job-notes',
      }),
    )
  if (url.pathname === '/api/watch/overview')
    return Promise.resolve(
      Response.json({
        items: agents.map((agent) => ({
          agent,
          thumbnail: null,
          status: 'Idle',
          live: false,
          surface: null,
        })),
      }),
    )
  if (url.pathname === '/api/now')
    return Promise.resolve(
      Response.json({
        asOfSeq: 1,
        now: new Date().toISOString(),
        paused: false,
        headline: { working: 1, needsYou: 0, text: 'One agent is working.' },
        lanes: [],
        handoffs: [],
        focusApproval: null,
        thread: null,
        madeToday: [],
      }),
    )
  if (url.pathname === '/api/reports')
    return Promise.resolve(
      jsonResponse(
        reportFixture((url.searchParams.get('range') as 'today' | '7d' | '30d' | null) ?? '7d'),
      ),
    )
  return Promise.resolve(
    Response.json(
      {
        asOfSeq: 0,
        items: [],
        rooms: [],
        directs: [],
        projects: [],
        columns: { planned: [], working: [], in_review: [], needs_you: [], done: [] },
      },
      { status: 200 },
    ),
  )
}
