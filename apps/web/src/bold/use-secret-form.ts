import { useCallback, useRef, useState } from 'react'
import { settingProblem, type SettingProblem } from './setting-problem.ts'

/**
 * A form that takes the security password (`PasswordField`). The password lives here alone: it is forgotten after every
 * answer, and when its field goes away, so that nothing is ever sent with a password nobody can see any more.
 */
export function useSecretForm(gone: string) {
  const [password, setPassword] = useState('')
  const field = useRef<HTMLInputElement | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SettingProblem | null>(null)

  /** The field is read, not driven, so it is emptied by hand. */
  const forget = useCallback(() => {
    setPassword('')
    if (field.current) field.current.value = ''
  }, [])
  const attach = useCallback((input: HTMLInputElement) => {
    field.current = input
    return () => {
      field.current = null
      setPassword('')
    }
  }, [])

  /** Sends once. `refused` may say something better than the server's sentence. */
  async function send<T>(
    work: () => Promise<T>,
    done: (answer: T) => void,
    refused?: (error: unknown) => SettingProblem | null | undefined | void,
  ) {
    setBusy(true)
    setProblem(null)
    try {
      done(await work())
    } catch (error) {
      setProblem(refused?.(error) ?? settingProblem(error, gone))
    } finally {
      forget()
      setBusy(false)
    }
  }
  return {
    password,
    field: { field: attach, onChange: setPassword },
    forget,
    busy,
    problem,
    setProblem,
    send,
  }
}
