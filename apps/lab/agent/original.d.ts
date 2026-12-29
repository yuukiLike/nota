declare module 'nota:original' {
  export const source: string
  export class InvalidOutput extends Error {}
  export function runAgent(
    input: string,
    system: string,
    ask: import('../../../packages/agent/types.ts').Model,
    search: import('../../../packages/agent/types.ts').Search,
    policy: { tools: string[]; rounds: number },
  ): Promise<import('../../../packages/agent/types.ts').Result>
}
