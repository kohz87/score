// A time the server gave can't be counted from by a computer whose own clock is wrong (Score is opened over a LAN too).
// Every answer carries the server's date, so the difference is known without a request of its own.
let ahead = 0

/** An answer came. One without a date (a test's, a worker's) says nothing. */
export function noteServerDate(response: Response): void {
  const at = Date.parse(response.headers?.get('date') ?? '')
  if (!Number.isNaN(at)) ahead = at - Date.now()
}

/** What the server's clock says now, to about a second. */
export const serverNow = (): number => Date.now() + ahead
