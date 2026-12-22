import type { Ref } from 'react'
import { Link } from 'react-router'
import type { SettingProblem } from './setting-problem.ts'

/** The security password of one form. The field is read, not driven: React would copy its text into the page's markup. */
export function PasswordField({
  field,
  onChange,
}: {
  field: Ref<HTMLInputElement>
  onChange: (password: string) => void
}) {
  return (
    <label className="bold-password-field">
      <span className="lab">Security password</span>
      <input
        ref={field}
        className="field"
        type="password"
        autoComplete="off"
        maxLength={1024}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  )
}

export function SettingRefusal({ problem }: { problem: SettingProblem | null }) {
  if (!problem) return null
  return (
    <>
      <p role="alert">{problem.text}</p>
      {problem.setPassword && (
        <Link className="link" to="/b/settings/security">
          Open Remote access and security
        </Link>
      )}
    </>
  )
}
