import { kindsOfWords, wordsOf, type Kind } from './words.ts'

// A statement for a database or a GraphQL service: it reads only when it is one plain SELECT, SHOW or DESCRIBE, or a `query`.

const COMMENT = /--|\/\*|#/
const without = (text: string): string =>
  text.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ').replace(/(?:--|#)[^\n]*/g, ' ')
const DELETES = /\b(?:delete|drop|truncate)\b/i
/** Not one of these may be there, wherever: `WITH g AS (DELETE …) SELECT`, `SELECT … INTO`. */
const WRITES =
  /\b(?:insert|update|alter|create|grant|revoke|merge|replace|call|exec|execute|into|lock|copy|vacuum|attach|pragma|load|rename|begin|commit|set|do|use)\b/i
/** `pg_terminate_backend(…)`. */
const DOES =
  /(?:terminate|kill|reload|unlink|write|sleep|nextval|setval|dblink|cmdshell|file|import|export|exec|notify|lock|remove|delete|send)\w*\s*\(/i

/** Empty: it only reads. */
export function kindsOfSql(text: string): Kind[] {
  if (DELETES.test(text) || DELETES.test(without(text))) return ['delete']
  const plain =
    /^\s*(?:select|show|describe|desc)\b[^;]*;?\s*$/i.test(text) &&
    !COMMENT.test(text) &&
    !WRITES.test(text) &&
    !DOES.test(text)
  return plain ? [] : ['unknown']
}

function kindsOfGraphql(text: string): Kind[] {
  const said = text.replace(/#[^\n]*/g, ' ').replace(/^[\s,\uFEFF]+/, '')
  if (/^(?:query\b|\{)/.test(said) && !/\b(?:mutation|subscription)\b/i.test(said)) return []
  // `deleteIssue` in it is a deed by name.
  const deeds = (said.match(/[A-Za-z_]\w*/g) ?? []).slice(0, 500).flatMap((name) => kindsOfWords(wordsOf(name))) // prettier-ignore
  return [...new Set<Kind>(['unknown', ...deeds.filter((kind) => kind !== 'read')])]
}

const GRAPHQL = /^[\s,\uFEFF]*(?:#[^\n]*\n[\s,]*)*(?:(?:query|mutation|subscription|fragment)\b[^{]*)?\{/i // prettier-ignore
/** What no one searches for: words that only a statement has beside each other. */
const SQL =
  /\b(?:delete\s+from|drop\s+(?:table|database|schema|view|index|role|user|column)|truncate\s+(?:table\s+)?["`\w.]+\s*;?\s*$|insert\s+into|update\s+\S+\s+set|alter\s+(?:table|role|user|database)|create\s+(?:or\s+replace\s+)?(?:table|view|index|role|user|function)|merge\s+into|replace\s+into|explain\s+analy[sz]e)\b|\bselect\b[\s\S]*\binto\b/i
const FIRST =
  /^[\s(]*(?:with|select|explain|delete|drop|insert|update|alter|create|truncate|grant|revoke|merge|call|exec|execute|replace|begin|show|describe|desc|pragma|vacuum|copy|set|do|attach)\b/i
const DATABASE = new Set(
  'sql query db database execute postgres postgresql mysql sqlite mariadb bigquery snowflake duckdb clickhouse redshift'.split(' '), // prettier-ignore
)

/** Whether a text among the arguments is a statement, and what it does then. Null: it is no statement. */
export function kindsOfText(tool: readonly string[], key: string, text: string): Kind[] | null {
  const words = wordsOf(key)
  if (words.some((word) => /^(?:sql|stmt|statements?)$/.test(word))) return kindsOfSql(text)
  if (GRAPHQL.test(text)) return kindsOfGraphql(text)
  if (tool.includes('graphql') && /^(?:query|document|graphql)$/.test(words.at(-1) ?? ''))
    return kindsOfGraphql(text)
  const bare = without(text)
  const asked = tool.some((word) => DATABASE.has(word)) && FIRST.test(bare)
  return asked || SQL.test(bare) || /^\s*(?:--\s|\/\*)/.test(text) ? kindsOfSql(text) : null
}
