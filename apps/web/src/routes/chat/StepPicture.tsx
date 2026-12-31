import { PressPicture } from './LargePicture.tsx'

/** The picture an agent took of a page, small in its step and whole over the page. A page draws it, so it is never a link. */
export const StepPicture = ({ mediaId }: { mediaId: string }) => (
  <PressPicture
    src={`/api/media/${encodeURIComponent(mediaId)}`}
    alt="The page as the agent saw it"
    label="Open the picture of the page"
    className="chat-step-picture"
    // Pictures are kept as long as the replay.
    gone={<p className="chat-step-cut">Score no longer keeps this picture.</p>}
  />
)
