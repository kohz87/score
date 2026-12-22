-- DECISIONS 197: a run's lead has no turn limit unless a person set one. max_lead_turns can't hold NULL, so this column says
-- whether its number is a limit (1) or only sizes the storage reserve (0).
ALTER TABLE orchestrations ADD COLUMN lead_turns_chosen INTEGER NOT NULL DEFAULT 1 CHECK (lead_turns_chosen IN (0, 1));
-- Both start forms always sent a number: 8 from Start a job, 20 from the older one. A run that hasn't ended loses such a limit,
-- also where a person did pick that very number: the two can't be told apart. An ended run keeps what it says.
UPDATE orchestrations SET lead_turns_chosen = 0
  WHERE planner = 'lead' AND (until_stopped = 1 OR max_lead_turns IN (8, 20))
    AND status IN ('running', 'paused');
