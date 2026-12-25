import type { CodeCommand } from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { newId } from '../../data/ids.ts'
import { useStream } from '../../data/query-client.ts'
import { ASKS } from './asks-queries.ts'
import { readCommands, readRest, runCommand, stopCommand } from './code-api.ts'
import { inFolder } from './code-queries.ts'
import { sentenceOf } from './code-words.ts'
import { further, isUnderWay, withCommand, withRest } from './terminal-model.ts'

const CLEARED = 'score.code.cleared.'
/** The last command that `clear` took from this screen; other browsers and the server still have it. */
function clearedIn(ref: string): string | null {
  try {
    return window.sessionStorage.getItem(CLEARED + ref)
  } catch {
    return null
  }
}

/** The commands of a folder, with the output as it grows. */
export function useTerminal(ref: string, on: boolean) {
  const client = useQueryClient()
  const stream = useStream()
  const [cleared, setCleared] = useState(() => clearedIn(ref))
  const [problem, setProblem] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const sent = useRef({ line: '', id: '' })
  const queryKey = inFolder(ref, 'commands')
  const list = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const commands = await readCommands(ref, signal)
      // A piece may have come while this was on its way.
      const known = client.getQueryData<CodeCommand[]>(inFolder(ref, 'commands')) ?? []
      return commands.map((one) =>
        further(
          known.find(({ id }) => id === one.id),
          one,
        ),
      )
    },
    ...{ enabled: on, retry: false, refetchOnWindowFocus: true },
  })

  const put = useCallback(
    (edit: (commands: CodeCommand[]) => CodeCommand[]) =>
      client.setQueryData<CodeCommand[]>(inFolder(ref, 'commands'), (now) => now && edit(now)),
    [client, ref],
  )
  // Gone with the page itself (useCodeEvents).
  useLayoutEffect(() => {
    if (!on) return
    /** Commands asked about now; true: told of once more meanwhile. */
    const asking = new Map<string, boolean>()
    async function follow(id: string): Promise<void> {
      if (asking.has(id)) {
        asking.set(id, true)
        return
      }
      const key = inFolder(ref, 'commands')
      const known = client.getQueryData<CodeCommand[]>(key)?.find((one) => one.id === id)
      if (!known) return client.invalidateQueries({ queryKey: key })
      asking.set(id, false)
      try {
        const rest = await readRest(ref, id, known.output.length)
        put((commands) => commands.map((one) => withRest(one, rest)))
      } catch {
        await client.invalidateQueries({ queryKey: key })
      }
      const again = asking.get(id)
      asking.delete(id)
      if (again) return follow(id)
    }
    return stream.subscribe((event) => {
      if (event.type === 'code.command.updated' && event.data.folder === ref)
        void follow(event.data.id)
    })
  }, [client, on, put, ref, stream])

  const commands = list.data ?? []
  const from = commands.findIndex(({ id }) => id === cleared) + 1
  const underWay = commands.find(isUnderWay)
  return {
    list,
    commands,
    shown: commands.filter((one, at) => at >= from || isUnderWay(one)),
    underWay,
    problem,
    sending,
    /** True: it is on its way or done, so the field can be emptied. */
    async run(line: string, onAsked?: (askId: string) => void): Promise<boolean> {
      setProblem(null)
      if (line.trim() === 'clear') {
        const last = commands.at(-1)?.id
        if (last === undefined) return true
        setCleared(last)
        try {
          window.sessionStorage.setItem(CLEARED + ref, last)
        } catch {
          // Then it is back after the page is loaded anew.
        }
        return true
      }
      if (sending) return false
      setSending(true)
      // The same line again, when its answer got lost, is one command.
      if (sent.current.line !== line) sent.current = { line, id: newId() }
      try {
        const command = await runCommand(ref, line, sent.current.id)
        sent.current = { line: '', id: '' }
        put((now) => withCommand(now, command))
        if (command.state === 'asking' && command.askId !== null) {
          void client.invalidateQueries({ queryKey: ASKS })
          onAsked?.(command.askId)
        }
        return true
      } catch (error) {
        setProblem(sentenceOf(error, 'The command wasn’t sent. Try again.'))
        return false
      } finally {
        setSending(false)
      }
    },
    async stop(id: string): Promise<void> {
      setProblem(null)
      try {
        const command = await stopCommand(ref, id)
        put((now) => withCommand(now, command))
      } catch (error) {
        setProblem(sentenceOf(error, 'It couldn’t be stopped. Try again.'))
      }
    },
  }
}
