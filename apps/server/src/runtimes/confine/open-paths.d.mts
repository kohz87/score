export function openPaths(paths: readonly string[]): number[]
export function closePaths(open: readonly number[]): void
export function withOpen<T>(paths: readonly string[], start: (open: number[]) => T): T
