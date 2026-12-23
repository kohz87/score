import { redoDepth, redo, undo, undoDepth } from '@codemirror/commands'
import type { EditorView } from '@codemirror/view'
import { useMemo, useRef, useState } from 'react'
import {
  activeFormats,
  alignColumn,
  applyTableOp,
  CALLOUT_TYPES,
  canApplyTableOp,
  deleteTable,
  insertRule,
  insertTable,
  setCallout,
  setHeading,
  tableAt,
  toggleCodeBlock,
  toggleInline,
  toggleList,
  toggleQuote,
  type CalloutType,
  type InlineKind,
  type ListKind,
} from './editor-commands.ts'
import { CodeLanguage, TablePicker } from './EditorToolbarPanels.tsx'
import { ICONS } from './editor-toolbar-icons.tsx'
import { Strip, Tool } from './EditorToolbarControls.tsx'
import { TableStrip } from './EditorTableStrip.tsx'
import { LinkForm } from './EditorLinkForm.tsx'
import type { EditorToolbarProps as Props, Panel } from './editor-toolbar-types.ts'
import { addImageFiles } from './image-insert.ts'
import { IMAGE_TYPES } from './knowledge-images.ts'
import type { TableOp } from './table-ops.ts'

export function EditorToolbar({
  view,
  state,
  notes,
  notice,
  onNotice,
  linkRequest,
  source,
  onToggleSource,
  aside,
}: Props) {
  // The prototype's six tools stand in one row; the rest wait behind the seventh and stay open once asked for.
  const [more, setMore] = useState(false)
  const [panel, setPanel] = useState<Panel>(null)
  const files = useRef<HTMLInputElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const active = useMemo(() => (state ? activeFormats(state) : null), [state])
  const table = useMemo(() => (state ? tableAt(state) : null), [state])
  const ready = view !== null && state !== null

  // The Mod-Alt-k shortcut asks for the link dialog (state adjusted while rendering, not in an effect).
  const [seenRequest, setSeenRequest] = useState(linkRequest)
  if (linkRequest !== seenRequest) {
    setSeenRequest(linkRequest)
    if (linkRequest > 0) setPanel('link')
  }

  const close = (restoreFocus = false) => {
    setPanel(null)
    if (restoreFocus) opener.current?.focus()
  }
  const toggle = (name: Exclude<Panel, null>, event?: { currentTarget: EventTarget }) => {
    opener.current = (event?.currentTarget as HTMLElement | undefined) ?? null
    setPanel((current) => (current === name ? null : name))
  }
  const run = (action: (editor: EditorView) => unknown) => {
    if (!view) return
    action(view)
    setPanel(null)
  }
  const inline = (kind: InlineKind) => run((editor) => toggleInline(editor, kind))
  const list = (kind: ListKind) => run((editor) => toggleList(editor, kind))
  const tableOp = (op: TableOp) => run((editor) => applyTableOp(editor, op))
  const can = (op: TableOp) => (state ? canApplyTableOp(state, op) : false)

  return (
    <div
      className="kn-toolbar"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && panel) {
          event.stopPropagation()
          close(true)
        }
      }}
    >
      <div className="kn-tb-row">
        <Strip label="Formatting">
          <Tool
            id={'bold'}
            label={'Bold'}
            icon={ICONS.bold}
            onRun={() => inline('bold')}
            shortcut={'Mod-b'}
            pressed={active?.bold ?? false}
            disabled={!ready}
          />
          <Tool
            id={'italic'}
            label={'Italic'}
            icon={ICONS.italic}
            onRun={() => inline('italic')}
            shortcut={'Mod-i'}
            pressed={active?.italic ?? false}
            disabled={!ready}
          />
          <Tool
            id={'heading'}
            label={'Heading'}
            icon={ICONS.heading}
            onRun={(event) => toggle('heading', event)}
            pressed={(active?.heading ?? 0) > 0 ? true : undefined}
            expanded={panel === 'heading'}
            controls={'kn-tb-panel'}
            disabled={!ready}
          />
          <Tool
            id={'bullet'}
            label={'Bulleted list'}
            icon={ICONS.bullet}
            onRun={() => list('bullet')}
            shortcut={'Mod-Shift-8'}
            pressed={active?.bullet ?? false}
            disabled={!ready}
          />
          <Tool
            id={'link'}
            label={'Link'}
            icon={ICONS.link}
            onRun={(event) => toggle('link', event)}
            shortcut={'Mod-Alt-k'}
            pressed={active?.link ?? false}
            expanded={panel === 'link'}
            controls={'kn-tb-panel'}
            disabled={!ready}
          />
          <Tool
            id={'code'}
            label={'Inline code'}
            icon={ICONS.code}
            onRun={() => inline('code')}
            shortcut={'Mod-e'}
            pressed={active?.code ?? false}
            disabled={!ready}
          />
          <Tool
            id={'more'}
            label={'More formatting'}
            icon={ICONS.more}
            onRun={() => setMore(!more)}
            expanded={more}
            controls={'kn-tb-more'}
          />
        </Strip>
        {aside}
      </div>
      {more && (
        <div id="kn-tb-more">
          <Strip label="More formatting" className="kn-tb-more">
            <Tool
              id={'undo'}
              label={'Undo'}
              icon={ICONS.undo}
              onRun={() => run((v) => undo(v))}
              shortcut={'Mod-z'}
              disabled={!ready || !state || undoDepth(state) === 0}
            />
            <Tool
              id={'redo'}
              label={'Redo'}
              icon={ICONS.redo}
              onRun={() => run((v) => redo(v))}
              shortcut={'Mod-Shift-z'}
              disabled={!ready || !state || redoDepth(state) === 0}
            />
            <span className="kn-tb-sep" aria-hidden="true" />
            <Tool
              id={'strike'}
              label={'Strikethrough'}
              icon={ICONS.strike}
              onRun={() => inline('strike')}
              shortcut={'Mod-Shift-x'}
              pressed={active?.strike ?? false}
              disabled={!ready}
            />
            <Tool
              id={'numbered'}
              label={'Numbered list'}
              icon={ICONS.numbered}
              onRun={() => list('numbered')}
              shortcut={'Mod-Shift-7'}
              pressed={active?.numbered ?? false}
              disabled={!ready}
            />
            <Tool
              id={'task'}
              label={'Checklist'}
              icon={ICONS.task}
              onRun={() => list('task')}
              shortcut={'Mod-Shift-9'}
              pressed={active?.task ?? false}
              disabled={!ready}
            />
            <Tool
              id={'quote'}
              label={'Quote'}
              icon={ICONS.quote}
              onRun={() => run((v) => toggleQuote(v))}
              pressed={active?.quote ?? false}
              disabled={!ready}
            />
            <span className="kn-tb-sep" aria-hidden="true" />
            <Tool
              id={'codeblock'}
              label={'Code block'}
              icon={ICONS.codeblock}
              onRun={(event) => toggle('code', event)}
              pressed={active?.codeBlock ?? false}
              expanded={panel === 'code'}
              controls={'kn-tb-panel'}
              disabled={!ready}
            />
            <Tool
              id={'callout'}
              label={'Callout'}
              icon={ICONS.callout}
              onRun={(event) => toggle('callout', event)}
              pressed={active?.callout ?? false}
              expanded={panel === 'callout'}
              controls={'kn-tb-panel'}
              disabled={!ready}
            />
            <Tool
              id={'rule'}
              label={'Horizontal rule'}
              icon={ICONS.rule}
              onRun={() => run((v) => insertRule(v))}
              disabled={!ready}
            />
            <Tool
              id={'table'}
              label={'Table'}
              icon={ICONS.table}
              onRun={(event) => toggle('table', event)}
              pressed={active?.table ?? false}
              expanded={panel === 'table'}
              controls={'kn-tb-panel'}
              disabled={!ready}
            />
            <Tool
              id={'image'}
              label={'Image'}
              icon={ICONS.image}
              onRun={() => files.current?.click()}
              disabled={!ready}
            />
            {onToggleSource && (
              <>
                <span className="kn-tb-sep" aria-hidden="true" />
                <Tool
                  id={'source'}
                  label={'Source'}
                  icon={null}
                  text={'Source'}
                  onRun={onToggleSource}
                  pressed={source ?? false}
                />
              </>
            )}
          </Strip>
        </div>
      )}
      <input
        ref={files}
        type="file"
        className="kn-sr"
        tabIndex={-1}
        aria-hidden="true"
        accept={IMAGE_TYPES.join(',')}
        multiple
        data-testid="image-input"
        onChange={(event) => {
          const picked = Array.from(event.currentTarget.files ?? [])
          event.currentTarget.value = ''
          if (view && picked.length > 0) void addImageFiles(view, picked, onNotice)
        }}
      />

      {panel && (
        <div id="kn-tb-panel" className="kn-tb-panel">
          {panel === 'heading' && (
            <div role="group" aria-label="Heading level" className="kn-tb-choices">
              {([1, 2, 3] as const).map((level) => (
                <button
                  key={level}
                  type="button"
                  aria-pressed={active?.heading === level}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => run((v) => setHeading(v, level))}
                >
                  Heading {level}
                </button>
              ))}
              <button
                type="button"
                aria-pressed={active?.heading === 0}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => run((v) => setHeading(v, 0))}
              >
                Paragraph
              </button>
            </div>
          )}
          {panel === 'code' && (
            <CodeLanguage
              onPick={(language) => run((v) => toggleCodeBlock(v, language))}
              inBlock={active?.codeBlock ?? false}
            />
          )}
          {panel === 'callout' && (
            <div role="group" aria-label="Callout type" className="kn-tb-choices">
              {CALLOUT_TYPES.map((type: CalloutType) => (
                <button
                  key={type}
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => run((v) => setCallout(v, type))}
                >
                  {type[0]!.toUpperCase() + type.slice(1)}
                </button>
              ))}
            </div>
          )}
          {panel === 'table' && (
            <TablePicker onPick={(columns, rows) => run((v) => insertTable(v, columns, rows))} />
          )}
          {panel === 'link' && view && state && (
            <LinkForm
              view={view}
              state={state}
              notes={notes}
              onDone={() => close(false)}
              onCancel={() => close(true)}
            />
          )}
        </div>
      )}

      {table && (
        <TableStrip
          ready={ready}
          can={can}
          onTable={tableOp}
          onAlign={(align) => run((v) => alignColumn(v, align))}
          onDelete={() => run((v) => deleteTable(v))}
        />
      )}

      {notice && (
        <p role="alert" className="kn-tb-notice">
          {notice}{' '}
          <button type="button" className="kn-link-button" onClick={() => onNotice(null)}>
            Dismiss
          </button>
        </p>
      )}
    </div>
  )
}
