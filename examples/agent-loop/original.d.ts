declare module 'nota:original' {
  export const source: string
  export class InvalidOutput extends Error {}
  export function runAgent(
    input: string,
    system: string,
    ask: import('@nota/agent/types').Model,
    search: import('@nota/agent/types').Search,
    policy: { tools: string[]; rounds: number },
  ): Promise<import('@nota/agent/types').Result>
}
