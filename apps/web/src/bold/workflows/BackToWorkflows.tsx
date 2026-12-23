import { Link } from 'react-router'
import { useMediaQuery } from '../../data/use-media.ts'
import { NARROW_QUERY } from '../bold-recipe-editor-model.ts'
import { boldRecipesLink } from '../bold-links.ts'

/** Only a narrow page needs it: a wider one has the list beside the workflow. */
export function BackToWorkflows() {
  if (!useMediaQuery(NARROW_QUERY)) return null
  return (
    <Link className="bold-rp-back" to={boldRecipesLink()}>
      ‹ Workflows
    </Link>
  )
}
