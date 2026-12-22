import './path-text.css'

/** A folder or file path that breaks after a slash, and inside a name only when that name is wider than the line. */
export function PathText({ path }: { path: string }) {
  // The slash stays with the name before it, so a line never starts with one.
  const parts = path.match(/[^/]*\/|[^/]+$/g) ?? []
  return (
    <code className="path-text" title={path}>
      {parts.map((part, index) => (
        <span key={index}>{part}</span>
      ))}
    </code>
  )
}
