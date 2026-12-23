import { resolve } from 'node:path'
import web from '../apps/web/vite.config.ts'

// The app's own build with the page of boards put into its routes (e2e/boards-app.ts). It goes with RT.U2-6.

const BEFORE = "{ path: 'tasks', Component: BoldTasksPage },"

export default {
  ...web,
  root: resolve(import.meta.dirname, '../apps/web'),
  plugins: [
    {
      name: 'boards-route',
      enforce: 'pre' as const,
      transform(code: string, id: string) {
        if (!id.endsWith('/src/App.tsx') || code.includes('BoardsPage')) return undefined
        if (!code.includes(BEFORE)) throw new Error('App.tsx has changed: put the route in anew')
        const routes = ['boards', 'boards/:boardId'].map(
          (path) => `{ path: '${path}', Component: BoardsPage }, `,
        )
        return (
          "import { BoardsPage } from './bold/boards/BoardsPage.tsx'\n" +
          code.replace(BEFORE, routes.join('') + BEFORE)
        )
      },
    },
    ...(web.plugins ?? []),
  ],
}
