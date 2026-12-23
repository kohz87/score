-- RT.U1-21: the messages that may hold a page typed as an HTML code block, which Results lists. An open panel asks again
-- every few seconds, so it must not read every message of a job. Wider than needed (words about HTML beside any code block
-- are in it too): `typedBlocks` decides. `exchanges/typed-pages.ts` asks with these exact words.
CREATE INDEX messages_typed_pages ON messages (job_id, created_at, id)
  WHERE author_kind = 'agent' AND deleted_at IS NULL
    AND (instr(parts, '```') > 0 OR instr(parts, '~~~') > 0) AND instr(lower(parts), 'htm') > 0;
