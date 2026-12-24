import { completeAnyWord, type CompletionSource } from '@codemirror/autocomplete'
import { EditorState } from '@codemirror/state'

/** Words of the open file, beside what its grammar knows. Nothing is asked elsewhere. */
export function wordsOfFile(isProse: boolean): ReturnType<typeof EditorState.languageData.of> {
  const source: CompletionSource = async (context) => {
    // In a text a list at every word is in the way; there it comes when it is asked for (Ctrl+Space).
    if (!context.explicit && (isProse || !context.matchBefore(/[\p{Alphabetic}_][\p{Alphabetic}\p{Number}_]/u))) return null // prettier-ignore
    const found = await completeAnyWord(context)
    // Without a type: what the grammar offers too, as a function of this file, is one line and not two.
    return found && { ...found, options: found.options.map(({ label }) => ({ label })) }
  }
  const data = [{ autocomplete: source }]
  return EditorState.languageData.of(() => data)
}
