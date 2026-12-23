import type { BoardModel } from './board-model.ts'

/** Somebody deleted the open board: what was typed on it and isn't anywhere else can still be read. */
export function BoardGone({ model }: { model: BoardModel | null }) {
  const texts = [
    ...(model?.questions.map(({ mine }) => mine) ?? []),
    ...(model?.waiting.flatMap(({ change, typed }) =>
      change.type === 'text'
        ? [change.text]
        : change.type === 'add' && typed
          ? [change.item.text]
          : [],
    ) ?? []),
    ...(model?.draft ? [model.draft.text] : []),
  ]
  return (
    <div className="board-note" role="status">
      <p>This board was deleted. Choose another one above.</p>
      {texts.length > 0 && (
        <>
          <p>What you typed and wasn’t saved:</p>
          {texts.map((text, at) => (
            <p key={at} className="board-unsaved" dir="auto">
              {text}
            </p>
          ))}
        </>
      )}
    </div>
  )
}
