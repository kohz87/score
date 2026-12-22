/** A tool gave the turn's place back while it waited for the person and got none again: the turn ends here. */
export class LostPlace extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : 'This turn has no place to work', { cause })
    this.name = 'LostPlace'
  }
}
