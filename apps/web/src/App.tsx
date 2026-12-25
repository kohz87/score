import { Outlet, redirect, replace, RouterProvider } from 'react-router'
import type { DataRouter, RouteObject } from 'react-router'
import { BoldTerminalPage } from './bold/BoldTerminal.tsx'
import { classicRedirectFor } from './shell/framed-paths.tsx'
import { BoldHome } from './bold/BoldHome.tsx'
import { HomePage } from './bold/home/HomePage.tsx'
import { BoldShell } from './bold/BoldShell.tsx'
import { BoldAgentPage } from './bold/BoldAgent.tsx'
import { BoldAttemptPage } from './bold/BoldAttempt.tsx'
import { BoldScreenPage } from './bold/BoldScreenPage.tsx'
import { BoldSettings } from './bold/BoldSettings.tsx'
import { BoldTeam } from './bold/BoldTeam.tsx'
import { BoldKnowledgePage } from './bold/BoldKnowledge.tsx'
import { AppsPage } from './bold/apps/AppsPage.tsx'
import { BoardsPage } from './bold/boards/BoardsPage.tsx'
import { CodePage } from './bold/code/CodePage.tsx'
import { PairPage, pairBrowser } from './routes/pair/PairPage.tsx'
import { BoldRecipesPage } from './bold/BoldRecipes.tsx'
import { BoldTasksPage } from './bold/BoldTasks.tsx'
import { BoldRepeatingPage } from './bold/repeating/BoldRepeating.tsx'
import { BoldSharedBrowserPage } from './bold/shared-browser/BoldSharedBrowserPage.tsx'
import { BoldScreensPage } from './bold/BoldScreens.tsx'
import { BoldReportsPage } from './bold/BoldReports.tsx'
import { BoldConnectors } from './bold/connectors/BoldConnectors.tsx'
import { SignedIn } from './bold/connectors/SignedIn.tsx'
import { movedPath } from './bold/workflows/old-links.ts'
import { WorkflowRuns } from './bold/workflows/WorkflowRuns.tsx'

function keepSearch(request: Request, path: string) {
  return `${path}${new URL(request.url).search}`
}

/**
 * A loader's request never carries the #hash. On the first load the browser's address is the one being opened, so its
 * hash is the one to keep; on a later navigation the address is still the old page's, whose hash must not be borrowed.
 */
export function hashOf(
  url: URL,
  here: Pick<Location, 'pathname' | 'search' | 'hash'> = window.location,
) {
  if (url.hash) return url.hash
  return here.pathname === url.pathname && here.search === url.search ? here.hash : ''
}

/** A redirect that keeps the query and the #hash (a loader's request has no hash of its own; see hashOf). */
function keepAll(request: Request, path: string) {
  const url = new URL(request.url)
  return `${path}${url.search}${hashOf(url)}`
}

/** Chats with the bell's panel open (BoldShellFrame reads `needs` and takes it out of the address). */
function needsAddress(request: Request) {
  const url = new URL(request.url)
  url.searchParams.set('needs', '1')
  return `/b?${url.searchParams}${hashOf(url)}`
}

/** The new shell's address for an old classic one (3.0.0: the classic shell is gone), query and hash kept. */
function classicLoader({ request }: { request: Request }) {
  const url = new URL(request.url)
  const target = classicRedirectFor(url.pathname, url.search, hashOf(url))
  return redirect(target ?? '/b')
}

/** RT.U1-3: every address that moved to Workflows redirects from the one table (workflows/old-links.ts). */
function movedLoader({ request }: { request: Request }) {
  const url = new URL(request.url)
  return redirect(movedPath(url.pathname, url.search, hashOf(url)) ?? '/b/workflows')
}

/** The moved addresses under `/b`, and the ones outside it. */
const MOVED_BOLD_PATHS = [
  'tasks/recipes',
  'tasks/recipes/:workflowId',
  'tasks/repeating',
  'recipes',
  'recipes/:workflowId',
  'runs/:briefId',
  'settings/recipes',
  'settings/recipes/:workflowId',
]
const MOVED_PATHS = [
  '/workflows',
  '/workflows/:workflowId',
  '/runs/:briefId',
  '/now/flow/workflows',
  '/now/flow/workflows/:workflowId',
  '/now/flow/:briefId',
]

/** Every address the classic shell served, each of which now leads into the new shell (see classicRedirectFor). */
const CLASSIC_PATHS = [
  '/chat',
  '/chat/*',
  '/team',
  '/team/*',
  '/knowledge',
  '/knowledge/*',
  '/reports',
  '/settings',
  '/settings/*',
  '/terminal',
  '/watch/:agentId',
  '/attempts/:attemptId',
]

export const appRoutes: RouteObject[] = [
  {
    Component: Outlet,
    children: [
      // 11.3a: the bold shell has its own prefix and frame; screens inside it land in later tasks.
      {
        path: '/b',
        Component: BoldShell,
        HydrateFallback: BoldShell,
        children: [
          { index: true, Component: BoldHome },
          { path: 'home', Component: HomePage },
          { path: 'agents', Component: BoldTeam },
          { path: 'agents/:agentId', Component: BoldAgentPage },
          { path: 'knowledge', Component: BoldKnowledgePage },
          { path: 'code', Component: CodePage },
          { path: 'code/:ref', Component: CodePage },
          { path: 'boards', Component: BoardsPage },
          { path: 'boards/:boardId', Component: BoardsPage },
          { path: 'apps', Component: AppsPage },
          { path: 'apps/:appId', Component: AppsPage },
          // 3.19.0: Team became Agents; the old addresses keep working, search and hash kept.
          { path: 'team', loader: ({ request }) => redirect(keepAll(request, '/b/agents')) },
          {
            path: 'team/*',
            loader: ({ request, params }) =>
              redirect(keepAll(request, `/b/agents/${params['*'] ?? ''}`)),
          },
          { path: 'screen/:agentId', Component: BoldScreenPage },
          { path: 'tasks', Component: BoldTasksPage },
          { path: 'tasks/:taskId', Component: BoldTasksPage },
          // Decision 190: Workflows is its own page (Designer, Scheduled, Runs).
          { path: 'workflows', Component: BoldRecipesPage },
          { path: 'workflows/scheduled', Component: BoldRepeatingPage },
          { path: 'workflows/runs', Component: WorkflowRuns },
          { path: 'workflows/:workflowId', Component: BoldRecipesPage },
          ...MOVED_BOLD_PATHS.map((path): RouteObject => ({ path, loader: movedLoader })),
          { path: 'screens', Component: BoldScreensPage },
          { path: 'screens/shared-browser', Component: BoldSharedBrowserPage },
          // RT.U1-30: what needs you is the bell's panel, over any page. Its old address opens Chats with the panel open.
          { path: 'needs-you', loader: ({ request }) => redirect(needsAddress(request)) },
          // Decision 190: Reports and Connectors are rail pages of their own.
          { path: 'reports', Component: BoldReportsPage },
          { path: 'connectors', Component: BoldConnectors },
          { path: 'connectors/signed-in', Component: SignedIn },
          {
            path: 'settings/usage',
            loader: ({ request }) => redirect(keepAll(request, '/b/reports')),
          },
          // 2.6.0: Watch is the replay on the agent's screen page.
          {
            path: 'watch/:agentId',
            loader: ({ request, params }) =>
              redirect(keepSearch(request, `/b/screen/${params.agentId ?? ''}`)),
          },
          { path: 'terminal', Component: BoldTerminalPage },
          { path: 'attempts/:attemptId', Component: BoldAttemptPage },
          // Decision 131 E: the Customizer lives inside Settings › Look; BoldSettings loads it.
          { path: 'settings/look/customize', Component: BoldSettings },
          { path: 'settings/look/customize/:themeId', Component: BoldSettings },
          { path: 'settings', Component: BoldSettings },
          { path: 'settings/:section', Component: BoldSettings },
          { path: '*', loader: () => redirect('/b') },
        ],
      },
      // `replace`: BoldHome tells by it that Score is being opened.
      { index: true, loader: () => replace('/b') },
      ...CLASSIC_PATHS.map((path): RouteObject => ({ path, loader: classicLoader })),
      ...MOVED_PATHS.map((path): RouteObject => ({ path, loader: movedLoader })),
      // Stored links and notifications from before 11.11 still open the page they meant.
      {
        path: '/now/watch/:agentId',
        loader: ({ request, params }) =>
          redirect(keepSearch(request, `/b/screen/${params.agentId ?? ''}`)),
      },
      {
        path: '/now/routines',
        loader: ({ request }) => redirect(keepSearch(request, '/b/agents')),
      },
      { path: '/now/*', loader: ({ request }) => redirect(keepSearch(request, '/b')) },
      { path: '/tasks/*', loader: ({ request }) => redirect(keepSearch(request, '/b/tasks')) },
      { path: '/u/*', loader: () => redirect('/b') },
      { path: '/pair', loader: pairBrowser, Component: PairPage },
      { path: '*', loader: () => redirect('/b') },
    ],
  },
]

export function App({ router }: { router: DataRouter }) {
  return <RouterProvider router={router} />
}
