import type { DatabaseSync } from 'node:sqlite'

// Whether words of a web page can be in a chat (R3-13h). Read from the steps themselves, which are stored before a tool runs: so it
// is known from the first moment, for helpers too (their steps stand in the run they work for), and after a restart. A result that
// was told in the main agent's chat brings them there as well (RT.U5-1, `main-agent/tell.ts`).

/** As the steps name them: Score's own, and those of the programs and of Hermes that sit in the same chat. */
export const WEB_TOOLS = [
  ...['web_fetch', 'web_search', 'browser'],
  ...['WebFetch', 'WebSearch', 'web_extract'],
] as const

export const webReached = (sqlite: DatabaseSync, jobId: string): boolean =>
  sqlite
    .prepare(
      `SELECT 1 FROM tool_calls t WHERE (t.tool IN (SELECT value FROM json_each(?)) OR t.tool LIKE 'browser!_%' ESCAPE '!') AND t.run_id IN (
         SELECT m.run_id FROM message_runs m WHERE m.job_id = ?
         UNION SELECT r.id FROM runs r JOIN score_sessions s
           ON s.agent_id = r.profile AND s.session_id = r.session_id WHERE s.job_id = ?)
       UNION ALL SELECT 1 FROM passed_tasks WHERE job_id = ? AND web = 1 LIMIT 1`,
    )
    .get(JSON.stringify(WEB_TOOLS), jobId, jobId, jobId) !== undefined
