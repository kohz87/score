import { Strip, Tool } from './EditorToolbarControls.tsx'
import type { TableOp } from './table-ops.ts'

/** The row of table tools, there while the caret is in a table. */
export function TableStrip({
  ready,
  can,
  onTable,
  onAlign,
  onDelete,
}: {
  ready: boolean
  can: (op: TableOp) => boolean
  onTable: (op: TableOp) => void
  onAlign: (align: 'left' | 'center' | 'right') => void
  onDelete: () => void
}) {
  return (
    <Strip label="Table" className="kn-tb-table">
      <span className="kn-tb-label" aria-hidden="true">
        Table
      </span>
      <Tool
        id={'row-above'}
        label={'Add row above'}
        icon={null}
        onRun={() => onTable({ kind: 'row', where: 'above' })}
        text={'+ Row above'}
        disabled={!ready || !can({ kind: 'row', where: 'above' })}
      />
      <Tool
        id={'row-below'}
        label={'Add row below'}
        icon={null}
        onRun={() => onTable({ kind: 'row', where: 'below' })}
        text={'+ Row below'}
        disabled={!ready || !can({ kind: 'row', where: 'below' })}
      />
      <Tool
        id={'row-delete'}
        label={'Delete row'}
        icon={null}
        onRun={() => onTable({ kind: 'delete-row' })}
        text={'Delete row'}
        disabled={!ready || !can({ kind: 'delete-row' })}
      />
      <span className="kn-tb-sep" aria-hidden="true" />
      <Tool
        id={'col-left'}
        label={'Add column left'}
        icon={null}
        onRun={() => onTable({ kind: 'column', where: 'left' })}
        text={'+ Col left'}
        disabled={!ready}
      />
      <Tool
        id={'col-right'}
        label={'Add column right'}
        icon={null}
        onRun={() => onTable({ kind: 'column', where: 'right' })}
        text={'+ Col right'}
        disabled={!ready}
      />
      <Tool
        id={'col-delete'}
        label={'Delete column'}
        icon={null}
        onRun={() => onTable({ kind: 'delete-column' })}
        text={'Delete column'}
        disabled={!ready || !can({ kind: 'delete-column' })}
      />
      <Tool
        id={'col-move-left'}
        label={'Move column left'}
        icon={null}
        onRun={() => onTable({ kind: 'move-column', direction: 'left' })}
        text={'← Move'}
        disabled={!ready || !can({ kind: 'move-column', direction: 'left' })}
      />
      <Tool
        id={'col-move-right'}
        label={'Move column right'}
        icon={null}
        onRun={() => onTable({ kind: 'move-column', direction: 'right' })}
        text={'Move →'}
        disabled={!ready || !can({ kind: 'move-column', direction: 'right' })}
      />
      <span className="kn-tb-sep" aria-hidden="true" />
      <Tool
        id={'align-left'}
        label={'Align column left'}
        icon={null}
        onRun={() => onAlign('left')}
        text={'Left'}
        disabled={!ready}
      />
      <Tool
        id={'align-center'}
        label={'Align column centre'}
        icon={null}
        onRun={() => onAlign('center')}
        text={'Centre'}
        disabled={!ready}
      />
      <Tool
        id={'align-right'}
        label={'Align column right'}
        icon={null}
        onRun={() => onAlign('right')}
        text={'Right'}
        disabled={!ready}
      />
      <span className="kn-tb-sep" aria-hidden="true" />
      <Tool
        id={'table-delete'}
        label={'Delete table'}
        icon={null}
        onRun={() => onDelete()}
        text={'Delete table'}
        disabled={!ready}
      />
    </Strip>
  )
}
