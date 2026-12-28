interface Message {
  result: {
    tools: { name: string }[]
    content: { type: string; text?: string; data?: string; mimeType?: string }[]
    isError?: true
  }
  error: { message: string }
}
export function screenServer(args: string[]): { command: string; args: string[] } | null
export function openScreen(args: string[]): Promise<{
  hello: Message
  pid: number | undefined
  request(method: string, params?: object): Promise<Message>
  use(name: string, input?: object): Promise<Message>
  close(): Promise<void>
} | null>
export function lookAtApp(args: string[], round: number): Promise<string>
