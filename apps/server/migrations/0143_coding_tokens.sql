-- RT.U1-36: the tokens of each run of a coding agent, a row for each model it used. Reports counts them at API prices. That is a
-- gauge and never money spent: `runs.cost_usd`, which spending limits read, knows nothing of this table.
CREATE TABLE coding_tokens (
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  model TEXT NOT NULL,                                       -- '': nothing said which one
  input_tokens INTEGER NOT NULL CHECK (input_tokens >= 0),   -- all of it, with what was read from and written to the cache
  cached_tokens INTEGER CHECK (cached_tokens >= 0),          -- read from the cache; NULL: not known
  cache_write_tokens INTEGER CHECK (cache_write_tokens >= 0),
  output_tokens INTEGER NOT NULL CHECK (output_tokens >= 0),
  CHECK ((cached_tokens IS NULL) = (cache_write_tokens IS NULL)),
  CHECK (cached_tokens IS NULL OR cached_tokens + cache_write_tokens <= input_tokens),
  PRIMARY KEY (run_id, model)
) STRICT, WITHOUT ROWID;

-- The programs say totals of the whole session at each turn. The last ones, to take off from what the next turn says.
CREATE TABLE coding_session_totals (
  runtime TEXT NOT NULL,
  session_id TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,  -- the turn that said them
  cost_usd REAL CHECK (cost_usd >= 0),
  models TEXT NOT NULL CHECK (json_valid(models)),             -- { model: { input, cached, cacheWrite, output } }
  PRIMARY KEY (runtime, session_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX coding_session_totals_run ON coding_session_totals (run_id);

-- What old runs say, and what the turn before in the same session said. Codex and Antigravity: tokens so far in the session.
-- Claude Code: tokens of the turn, dollars so far in the session.
CREATE TEMP TABLE said AS
SELECT id, model, runtime, session_id, started_at, input_tokens, output_tokens, cost_usd,
  LAG(input_tokens) OVER turns AS input_before, LAG(output_tokens) OVER turns AS output_before
FROM runs
WHERE runtime IN ('claude-code', 'codex', 'antigravity', 'opencode')
  AND input_tokens >= 0 AND output_tokens >= 0 AND input_tokens + output_tokens > 0
WINDOW turns AS (PARTITION BY runtime, session_id ORDER BY started_at, id);
-- Without a session, or with a smaller number than before (the session began again), all of it is the run's own.
CREATE TEMP TABLE own AS
SELECT id, model, input_tokens - IIF(goes_on, input_before, 0) AS input, output_tokens - IIF(goes_on, output_before, 0) AS output,
  goes_on, output_tokens AS output_said
FROM (
  SELECT *, COALESCE(runtime IN ('codex', 'antigravity') AND session_id IS NOT NULL
    AND input_before <= input_tokens AND output_before <= output_tokens, 0) AS goes_on
  FROM said
);
CREATE TEMP TABLE costs AS
SELECT id, runtime, session_id, started_at, cost_usd,
  LAG(cost_usd) OVER (PARTITION BY runtime, session_id ORDER BY started_at, id) AS cost_before
FROM runs WHERE runtime = 'claude-code' AND session_id IS NOT NULL AND cost_usd >= 0;

-- Nobody kept the cached share of these.
INSERT INTO coding_tokens (run_id, model, input_tokens, output_tokens) SELECT id, COALESCE(model, ''), input, output FROM own;

-- The totals each session goes on from: the last ones said, and for Claude Code's tokens the sum of the turns since its dollars
-- last began again.
INSERT INTO coding_session_totals (runtime, session_id, run_id, cost_usd, models)
SELECT runtime, session_id, id, NULL, json_object('', json_object(
  'input', input_tokens, 'cached', NULL, 'cacheWrite', NULL, 'output', output_tokens))
FROM (
  SELECT *, ROW_NUMBER() OVER (PARTITION BY runtime, session_id ORDER BY started_at DESC, id DESC) AS back
  FROM said WHERE runtime IN ('codex', 'antigravity') AND session_id IS NOT NULL
) WHERE back = 1;
INSERT INTO coding_session_totals (runtime, session_id, run_id, cost_usd, models)
SELECT c.runtime, c.session_id, c.id, c.cost_usd, COALESCE((
  SELECT json_group_object(model, json_object('input', input, 'cached', NULL, 'cacheWrite', NULL, 'output', output))
  FROM (
    SELECT COALESCE(s.model, '') AS model, SUM(s.input_tokens) AS input, SUM(s.output_tokens) AS output
    FROM said s WHERE s.runtime = c.runtime AND s.session_id = c.session_id AND s.started_at >= c.began
    GROUP BY 1
  )), '{}')
FROM (
  SELECT *, ROW_NUMBER() OVER (PARTITION BY session_id ORDER BY started_at DESC, id DESC) AS back,
    MAX(IIF(cost_before <= cost_usd, NULL, started_at)) OVER (PARTITION BY session_id) AS began
  FROM costs
) c WHERE back = 1;

-- A run holds its own share from now on. Triggers of `runs` bring the spending of chats in line. In whole billionths of a dollar,
-- as limits count.
UPDATE runs SET cost_usd = (ROUND(costs.cost_usd * 1e9) - ROUND(costs.cost_before * 1e9)) / 1e9
FROM costs WHERE costs.id = runs.id AND costs.cost_before <= costs.cost_usd;
UPDATE runs SET input_tokens = own.input, output_tokens = own.output FROM own WHERE own.id = runs.id AND own.goes_on;
-- The speed under a reply was told from the session's output.
UPDATE messages SET speed = json_set(messages.speed, '$.outputTokens', own.output,
  '$.tokensPerSecond', json_extract(messages.speed, '$.tokensPerSecond') * NULLIF(own.output, 0) / own.output_said)
FROM own JOIN message_runs ON message_runs.run_id = own.id
WHERE own.goes_on AND own.output_said > 0 AND messages.id = message_runs.message_id AND messages.speed IS NOT NULL;

DROP TABLE costs;
DROP TABLE own;
DROP TABLE said;
