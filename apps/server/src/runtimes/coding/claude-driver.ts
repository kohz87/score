import { CODING_EFFORTS, type CodingSignedIn } from '@score/contract'
import { join } from 'node:path'
import { z } from 'zod'
import { checkedEffort } from './types.ts'
import { inRoots } from './worker-sources.ts'
import { CHAT_FULL_AT } from '../../domain/coding-context.ts'
import { createClaudeParser } from './claude-parser.ts'
import { claudeDenyRules, claudeWriteRules } from './claude-rules.ts'
import { claudeLong } from './long-work/claude-long.ts'
import { memoryToolNames } from './memory/step.ts'
import { SCREEN_SERVER } from './screen/types.ts'
import type { CodingDriver, DriverRunOptions } from './types.ts'

const CLAUDE_EFFORTS = CODING_EFFORTS['claude-code']!

// Shell use at `workspace-write`: read-only queries. Everything else a shell could do is asked, or refused where nobody can be.
const ALLOWED_UNASKED = ['Bash(git status:*)', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(ls:*)']
/**
 * Where somebody can be asked, diff and log are. `--output=x` writes and `--no-index` reads elsewhere, and a project's
 * settings can name a program for `diff`; a rule holds only the beginning of a command, so it can't leave those out. The other
 * list stays as it is: it is a part of what was approved for a worker.
 */
const ALLOWED_ASKING = ALLOWED_UNASKED.filter((rule) => !/diff|log/.test(rule))

/**
 * `claude auth status` prints JSON that also names the account. Only `loggedIn` is read, and it has to agree with the exit
 * code; anything else is "couldn't check".
 */
export function claudeSignedIn(exitCode: number | null, stdout: string): CodingSignedIn {
  let answer: unknown
  try {
    answer = JSON.parse(stdout)
  } catch {
    return 'unknown'
  }
  const { data } = z.object({ loggedIn: z.boolean() }).safeParse(answer)
  if (exitCode === 0 && data?.loggedIn === true) return 'signed_in'
  return exitCode === 1 && data?.loggedIn === false ? 'signed_out' : 'unknown'
}

export const claudeDriver: CodingDriver = {
  // A background sub-agent makes Claude Code report a second result, and one run has one result (claude-parser). With this
  // set the same request runs in the foreground: tested on 2.1.319 (docs/briefs/SA-subagents.md).
  // Each command begins in the folder that its card shows, wherever the one before went (RT.CC-11).
  runEnv: {
    CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
    CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR: '1',
  },
  // Since 2.1.217; the program's own limit is far higher.
  atOnceAs: 'CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS',
  // Without it some models have no list to keep (docs/runbooks/LW-1-real-check.md, point 10).
  stepsAs: 'tools',
  stepsEnv: { CLAUDE_CODE_ENABLE_TODO_TOOLS: '1' },
  runtime: 'claude-code',
  resumeRefusal: /^No conversation found with session ID\b/i,
  label: 'Claude Code',
  executable: 'claude',
  // 2.1.296: real read-only turns on 2026-10-13 (7.7a live check; captured record shapes in coding-drivers-verdicts.test.ts), owner
  // decision 77.
  // 2.1.301: real read-only turn on 2026-10-16 (owner-approved), record shapes unchanged. 2.1.302: a read-only turn and a
  // workspace-write turn with a sub-agent on 2026-10-17 (decision 95), both replayed without loss.
  // 2.1.355: both levels, resuming, two at once and turned off, with the real program (docs/runbooks/RT.CC-real-check.md).
  // 2.1.358: chats with approval cards on 2026-12-24 (docs/runbooks/RT.CC-11-real-check.md).
  testedVersions: ['2.1.295', '2.1.296', '2.1.301', '2.1.302', '2.1.355', '2.1.358'],
  supported: true,
  quota: 'Uses your Claude plan quota (the CLI’s own login).',
  instructions: 'file',
  verifiedPermissions: ['read-only', 'workspace-write', 'full'],
  // Only its own rules keep it from some folders (`claudeDenyRules`): nothing around it does.
  requiresReadAck: () => true,
  signInStatus: { args: ['auth', 'status'], since: '2.1.295', read: claudeSignedIn },
  parseVersion(output) {
    return /^(\d+\.\d+\.\d+)\b.*Claude Code/m.exec(output.trim())?.[1] ?? null
  },
  buildArgs(options: DriverRunOptions) {
    const args = ['-p', '--output-format', 'stream-json', '--verbose']
    const { long } = options
    const screen = options.worker ? null : options.screen
    // Its tools change nothing but a screen of their own, so nobody is asked about them.
    // Nor about the agent's own notes, and only about these three: who may write and what waits, Score decides (memory/turn.ts).
    const memory = options.worker ? null : options.memory
    const ownTools = [
      ...(screen ? [`mcp__${SCREEN_SERVER}`] : []),
      ...(memory ? memoryToolNames : []),
    ]
    if (long) args.push('--input-format', 'stream-json')
    // The point at which it shortens its chat by itself, said by Score, so that Score knows it (domain/coding-context.ts). It is the
    // program's own (docs/runbooks/context-size-real-check.md), and no more than the model holds. A worker's launch is as approved.
    if (!options.worker) args.push('--autocompact', String(CHAT_FULL_AT))
    const asks =
      options.permission === 'workspace-write' &&
      !options.worker &&
      (long ? long.asks : options.askConfig)
    // What the mode doesn't allow is asked through Score's bridge (RT.CC-11), and refused where nobody could answer.
    // In long work they come over the open input itself, with why it asks (docs/runbooks/LW-1-real-check.md, point 1).
    if (asks === true)
      args.push('--permission-prompts', 'host', '--permission-prompt-tool', 'stdio')
    else if (asks)
      args.push(...['--permission-prompts', 'host', '--permission-prompt-tool', 'mcp__score__ask'])
    else args.push('--permission-prompts', 'none')
    const servers = [asks, screen?.file, memory?.file].filter((file) => typeof file === 'string')
    if (servers.length > 0) args.push('--mcp-config', ...servers)
    switch (options.permission) {
      case 'read-only':
        // Only the reading tools exist at all; dontAsk refuses anything else.
        args.push('--permission-mode', 'dontAsk', '--tools', 'Read,Grep,Glob')
        if (ownTools.length > 0) args.push('--allowed-tools', ownTools.join(','))
        break
      case 'workspace-write':
        args.push(
          '--permission-mode',
          'acceptEdits',
          '--allowed-tools',
          [...(asks ? ALLOWED_ASKING : ALLOWED_UNASKED), ...ownTools].join(','),
        )
        break
      case 'full':
        args.push('--permission-mode', 'bypassPermissions', '--allow-dangerously-skip-permissions')
        break
    }
    if (options.settingsPath) args.push('--settings', options.settingsPath)
    // No agent uses an MCP server the person connected for their own sessions (7.7b §3; chats too since RT.CC-4: with
    // 2.1.355 a server of the person's account was among the tools of an agent that may write).
    args.push('--strict-mcp-config')
    args.push(
      '--disallowed-tools',
      [
        ...claudeDenyRules(options.denyPaths, options.denyFiles),
        ...(options.denyWrites ? claudeWriteRules(options.denyWrites, long !== undefined) : []),
        ...(options.subagentsOff ? ['Agent', 'Task'] : []),
        // It appears once somebody answers prompts, and Score has no place for its questions yet.
        ...(asks ? ['AskUserQuestion'] : []),
        // Watches something without end, beside the commands that are counted.
        ...(long ? ['Monitor'] : []),
      ].join(','),
    )
    if (options.model) args.push('--model', options.model)
    const effort = checkedEffort(options.effort, CLAUDE_EFFORTS)
    if (effort) args.push('--effort', effort)
    if (options.sessionId) args.push('--resume', options.sessionId)
    // The owner's role and instructions (PLAN 8.8): a file, never the text on argv. Claude Code records the system prompt
    // once per conversation, so a resumed session renders it fresh for an edit to apply (`claude --help`, 2.1.301).
    if (options.instructionsFile) args.push('--append-system-prompt-file', options.instructionsFile)
    if (options.refreshSystemPrompt) args.push('--system-prompt-snapshot', 'off')
    // Claude Code's own advisor (3.14.1; documented at code.claude.com/docs/en/advisor, not in `--help`). Not one of the
    // worker's checked flags: sent on every turn of an agent with its own advisor set, and a CLI without it fails that turn visibly.
    if (options.advisorModel) args.push('--advisor', options.advisorModel)
    return args
  },
  asks: {
    // 2.1.355: tried by the lead with these arguments (2026-12-24, docs/runbooks/RT.CC-11-real-check.md).
    versions: ['2.1.355', '2.1.358'],
    help: {
      args: ['--help'],
      flags: [
        {
          flag: '--permission-prompts',
          // `--permission-prompt-tool` has no entry of its own.
          phrases: ['"host" (the SDK host or --permission-prompt-tool)'],
        },
        { flag: '--mcp-config', phrases: ['Load MCP servers from JSON files or strings'] },
        {
          flag: '--strict-mcp-config',
          phrases: [
            [
              'Only use MCP servers from --mcp-config, ignoring all other MCP configurations',
              'Only use built-in MCP servers and those from --mcp-config, ignoring all other MCP configurations',
            ],
          ],
        },
        { flag: '--disallowed-tools', phrases: ['list of tool names to deny'] },
      ],
    },
  },
  worker: {
    // Checked against `claude --help` of 2.1.296 (the installed CLI, 2026-10-13); 2.1.295 is the pinned test version.
    // 2.1.302: `--strict-mcp-config` and `--setting-sources` help text identical to 2.1.301 (2026-10-18).
    // 2.1.311 (the installed CLI, 2026-10-27): `--strict-mcp-config` and `--setting-sources` help text identical;
    // `--permission-mode` still offers dontAsk, acceptEdits and bypassPermissions (it adds auto and manual, never sent);
    // `--tools`, `--disallowed-tools`, `--settings`, `--system-prompt-snapshot`, `--resume` unchanged. New opt-in flags
    // (`--restricted`, `--safe-mode`) aren't used.
    // 2.1.355 (2026-12-24, the real program with an agent's own arguments): with `--strict-mcp-config` no tool of any MCP
    // server was among its tools; without it one of the person's account was.
    // 2.1.358 (2026-12-24): the same with that flag, in two real turns; the help check passes.
    versions: ['2.1.295', '2.1.296', '2.1.301', '2.1.302', '2.1.311', '2.1.355', '2.1.358'],
    neutralised: [
      {
        source: 'MCP servers (user, project, local and managed)',
        flag: '--strict-mcp-config',
        evidence:
          '"--strict-mcp-config  Only use MCP servers from --mcp-config, ignoring all other MCP configurations" (no --mcp-config is passed)',
      },
    ],
    // `--setting-sources` is documented ("Comma-separated list of setting sources to load (user, project, local)"), but the
    // help does not say what an empty list does, so the settings sources are bound by identity instead of switched off.
    bound: ({ home, workspace, env }) => {
      const config = env['CLAUDE_CONFIG_DIR'] ?? join(home, '.claude')
      return [
        join(config, 'settings.json'),
        join(config, 'CLAUDE.md'),
        ...inRoots(workspace, '.claude', 'settings.json'),
        ...inRoots(workspace, '.claude', 'settings.local.json'),
        ...inRoots(workspace, 'CLAUDE.md'),
        ...inRoots(workspace, 'CLAUDE.local.md'),
        ...inRoots(workspace, '.claude', 'CLAUDE.md'),
        '/etc/claude-code/managed-settings.json',
        '/etc/claude-code/CLAUDE.md',
      ]
    },
    help: {
      args: ['--help'],
      // The wording of 2.1.311 (2026-10-27) and, where it differs, of 2.1.355 (2026-12-24). There "--strict-mcp-config" keeps
      // the servers that are built in; what the person configured is ignored as before. By their documentation both levels of a
      // worker refuse a tool of such a server (it would prompt); that wasn't tried.
      // Lists that grow (permission modes) are checked for the entries Score uses.
      flags: [
        { flag: '--print', phrases: ['Print response and exit'] },
        { flag: '--output-format', phrases: ['"stream-json" (realtime streaming)'] },
        {
          flag: '--verbose',
          phrases: [['Override verbose mode setting from config', 'Override the verbose setting']],
        },
        { flag: '--model', phrases: ['Model for the current session.'] },
        { flag: '--resume', phrases: ['Resume a conversation by session ID'] },
        {
          flag: '--permission-mode',
          phrases: ['Permission mode to use for the session', '"dontAsk"', '"acceptEdits"'],
        },
        {
          flag: '--permission-prompts',
          phrases: ['"none" (nobody: anything that would prompt is denied automatically'],
        },
        {
          flag: '--tools',
          phrases: [
            [
              'Specify the list of available tools from the built-in set. Use "" to disable all tools',
              'Built-in tools to make available: "" for none',
            ],
          ],
        },
        { flag: '--disallowed-tools', phrases: ['list of tool names to deny'] },
        { flag: '--allowed-tools', phrases: ['list of tool names to allow'] },
        {
          flag: '--settings',
          phrases: [
            [
              'Path to a settings JSON file or a JSON string to load additional settings from',
              'Settings file or JSON string to load more settings from',
            ],
          ],
        },
        {
          flag: '--setting-sources',
          phrases: ['Comma-separated list of setting sources to load (user, project, local).'],
        },
        {
          flag: '--strict-mcp-config',
          phrases: [
            [
              'Only use MCP servers from --mcp-config, ignoring all other MCP configurations',
              'Only use built-in MCP servers and those from --mcp-config, ignoring all other MCP configurations',
            ],
          ],
        },
      ],
    },
    reach: (permission, workspace) =>
      permission === 'read-only'
        ? {
            text: `Reads files in ${workspace}. It can’t change files, run commands or use the network.`,
            beyondWorkspace: false,
          }
        : {
            text: `Reads and edits files in ${workspace}, and runs read-only git commands and ls there. Anything else it tries is refused.`,
            beyondWorkspace: false,
          },
  },
  box: { since: '2.1.358' },
  long: claudeLong,
  // The oldest that was seen with tools of Score (docs/runbooks/RT.CC-11-real-check.md); its notes weren't tried yet.
  memory: { since: '2.1.355' },
  createParser: ({ cwd, memory }) => createClaudeParser(cwd, memory),
  settingsFile(denyPaths, denyFiles) {
    return {
      name: 'claude-settings.json',
      content: JSON.stringify(
        { permissions: { deny: claudeDenyRules(denyPaths, denyFiles) } },
        null,
        2,
      ),
    }
  },
}
