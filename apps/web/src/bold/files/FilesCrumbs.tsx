import type { TreeRow } from '../../components/file-tree/tree-model.ts'

/** Where the current row lies: each folder above it leads to that folder in the tree. */
export function FilesCrumbs({
  top,
  trail,
  onGo,
}: {
  top: string
  trail: readonly TreeRow[]
  /** Null: the top of the tree. */
  onGo: (id: string | null) => void
}) {
  const parts = trail.flatMap((row) =>
    row.type === 'item' ? [{ id: row.id, name: row.item.name }] : [],
  )
  return (
    <nav className="bold-files-crumbs" aria-label="Location">
      <ol>
        {[{ id: null, name: top }, ...parts].map(({ id, name }, index, all) => (
          <li key={id ?? ''}>
            <button
              type="button"
              aria-current={index === all.length - 1 ? 'location' : undefined}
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
