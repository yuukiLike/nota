import { noteTools, type Flow } from './catalog.ts'

// Studio receives only the possible transitions. A trial records its actual path separately.
function flow(start: string, routes: Record<string, string[]>): Flow {
  const all = { __start__: [start], ...routes }
  return {
    nodes: [...Object.keys(all), '__end__'],
    edges: Object.entries(all).flatMap(([source, targets]) =>
      targets.map((target) => ({ source, target, conditional: targets.length > 1 })),
    ),
  }
}

export const noteFlow = () =>
  flow('model', {
    model: ['__end__', ...noteTools.map((t) => t.id)],
    ...Object.fromEntries(noteTools.map((t) => [t.id, [t.access === 'read' ? 'model' : '__end__']])),
  })
export const vocabularyFlow = () =>
  flow('extract', {
    extract: ['__end__', 'search_vocabulary'],
    search_vocabulary: ['__end__', 'propose_word'],
    propose_word: ['__end__'],
  })
