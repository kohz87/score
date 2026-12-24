import type { WebSource } from '@score/contract'
import './step-sources.css'

/** The pages a web search rests on. The provider’s terms want them as links a person can see and press. */
export function StepSources({ sources }: { sources: readonly WebSource[] }) {
  return (
    <ul className="chat-step-sources" aria-label="Sources">
      {sources.map(({ url, title, age }) => (
        <li key={url}>
          <a href={url} target="_blank" rel="noopener noreferrer">
            {title}
          </a>
          <span>
            {new URL(url).host}
            {age && ` · ${age}`}
          </span>
        </li>
      ))}
    </ul>
  )
}
