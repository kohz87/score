import { MARK_BOX, MARK_LINES, MARK_WIDTH } from './score-mark.ts'

/** The mark in the colours of the look. Always beside or inside something that says "Score". */
export function ScoreMark({ size }: { size: number }) {
  return (
    <svg
      className="score-mark"
      viewBox={MARK_BOX}
      width={size}
      height={size}
      fill="none"
      strokeWidth={MARK_WIDTH}
      strokeLinecap="round"
      aria-hidden="true"
    >
      {MARK_LINES.map(({ d, accent }) => (
        <path key={d} d={d} stroke={accent ? 'var(--mark)' : 'currentColor'} />
      ))}
    </svg>
  )
}
