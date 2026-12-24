-- RT.U2-12: Knowledge as a file tree. Tags are indexed (disposable, from the notes' frontmatter); the right of the
-- agents to one note or file is state of its own and is kept through moves, renames and a rebuilt index.
CREATE TABLE knowledge_tags (
  path TEXT NOT NULL,
  tag TEXT NOT NULL,
  -- its place in the note
  position INTEGER NOT NULL,
  PRIMARY KEY (path, tag)
) STRICT;
CREATE INDEX knowledge_tags_tag ON knowledge_tags (tag);

-- No row: what the switch of Knowledge says. `fold` is the path in one spelling: a file system may not tell `A.md` from
-- `a.md`, so a path without a row of its own takes the right of one that differs only by that.
CREATE TABLE knowledge_rights (
  path TEXT PRIMARY KEY,
  fold TEXT NOT NULL,
  access TEXT NOT NULL CHECK (access IN ('edit', 'read', 'none'))
) STRICT;
CREATE INDEX knowledge_rights_fold ON knowledge_rights (fold);

-- Search finds folder and tags too, so both are columns beside title and text. The text is copied, not read again: by
-- a temporary table, because renaming a table checks the whole schema again (50 ms each, in every new database).
CREATE TEMP TABLE knowledge_text_copy AS
  SELECT f.rowid AS id, f.path, f.title, rtrim(f.path, replace(f.path, '/', '')) AS folder,
         COALESCE(json_extract(n.frontmatter_json, '$.tags'), '') AS tags, f.body
  FROM knowledge_fts f JOIN knowledge_notes n ON n.id = f.rowid;
DROP TABLE knowledge_fts;
CREATE VIRTUAL TABLE knowledge_fts USING fts5(
  path UNINDEXED,
  title,
  folder,
  tags,
  body,
  tokenize = 'unicode61 remove_diacritics 2'
);
INSERT INTO knowledge_fts (rowid, path, title, folder, tags, body)
  SELECT id, path, title, folder, tags, body FROM temp.knowledge_text_copy;
DROP TABLE temp.knowledge_text_copy;

-- Every file has a row now, also one without text: its name and folder can be found.
CREATE TEMP TABLE knowledge_doc_text_copy AS
  SELECT d.id, d.path, substr(d.path, length(rtrim(d.path, replace(d.path, '/', ''))) + 1) AS title,
         rtrim(d.path, replace(d.path, '/', '')) AS folder, COALESCE(f.body, '') AS body
  FROM knowledge_documents d LEFT JOIN knowledge_doc_fts f ON f.rowid = d.id;
DROP TABLE knowledge_doc_fts;
CREATE VIRTUAL TABLE knowledge_doc_fts USING fts5(
  path UNINDEXED,
  title,
  folder,
  body,
  tokenize = 'unicode61 remove_diacritics 2'
);
INSERT INTO knowledge_doc_fts (rowid, path, title, folder, body)
  SELECT id, path, title, folder, body FROM temp.knowledge_doc_text_copy;
DROP TABLE temp.knowledge_doc_text_copy;
