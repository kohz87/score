/** What an agent is told when a person asks for a drawing from the page of a board. The id is what its tools take. */
export const drawRequest = (board: { id: string; name: string }, text: string): string =>
  `On the board '${board.name}' (\`${board.id}\`): ${text.trim()}`
