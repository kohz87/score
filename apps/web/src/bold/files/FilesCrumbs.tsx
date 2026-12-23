import type { TreeRow } from '../../components/file-tree/tree-model.ts'

/**
 * Where the current row lies: each folder above it leads to that folder in the tree. A row at the top lies in nothing, and
 * whose files these are stands in the choice above the tree, so there it says nothing.
 */
export function FilesCrumbs({
  trail,
  onGo,
}: {
  trail: readonly TreeRow[]
  onGo: (id: string) => void
}) {
  const parts = trail.flatMap((row) =>
    row.type === 'item' ? [{ id: row.id, name: row.item.name }] : [],
  )
  if (parts.length < 2) return null
  return (
    <nav className="bold-files-crumbs" aria-label="Location">
      <ol>
        {parts.map(({ id, name }, index) => (
          <li key={id}>
            <button
              type="button"
              aria-current={index === parts.length - 1 ? 'location' : undefined}
              onClick={() => onGo(id)}
            >
              {name}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  )
}
