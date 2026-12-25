import type { ReactNode } from 'react'
import { Link } from 'react-router'

/** A link that Score's server gave: a page of Score, or an address of the web in its own tab. Anything else is only words. */
export function WhereRead({
  link,
  className,
  children,
}: {
  link: string | null
  className?: string
  children: ReactNode
}) {
  if (link !== null && /^\/b(?:[/?#]|$)/.test(link))
    return (
      <Link className={className} to={link}>
        {children}
      </Link>
    )
  if (link?.startsWith('https://'))
    return (
      <a className={className} href={link} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    )
  return <span>{children}</span>
}
