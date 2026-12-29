import type { Graph } from '@langchain/core/runnables/graph'
import type { RunnableConfig } from '@langchain/core/runnables'
import type { Flow } from './catalog.ts'

// Nested graph nodes re-read these flags. Disable implicit tracing/logging
// once in the Nota process, before any private drafts reach a graph.
if (typeof process !== 'undefined' && process.env) {
  for (const key of [
    'LANGCHAIN_TRACING',
    'LANGCHAIN_TRACING_V2',
    'LANGSMITH_TRACING',
    'LANGSMITH_TRACING_V2',
    'LANGCHAIN_VERBOSE',
  ])
    delete process.env[key]
}

export { Annotation, END, START, StateGraph } from '@langchain/langgraph'

// Send only topology. Runnable instances and graph state stay on the server.
export async function describeGraph(graph: {
  getGraphAsync(config: RunnableConfig): Promise<Graph>
}): Promise<Flow> {
  const { nodes, edges } = await graph.getGraphAsync({})
  return {
    nodes: Object.keys(nodes),
    edges: edges.map(({ source, target, conditional }) => ({
      source,
      target,
      conditional: !!conditional,
    })),
  }
}

// Studio trials only. Ignore nested callbacks and never collect node inputs.
export function recordNodes(path?: string[]): RunnableConfig['callbacks'] {
  if (!path) return
  return [
    {
      handleChainStart(_chain, _inputs, _id, _type, tags, metadata) {
        const node = metadata?.langgraph_node
        if (
          typeof node === 'string' &&
          node !== '__start__' &&
          tags?.includes('graph:step:' + metadata?.langgraph_step)
        )
          path.push(node)
      },
    },
  ]
}
