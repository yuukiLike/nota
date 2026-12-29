import { z } from 'zod'
import {
  noteTools,
  wordTools,
  vocabularyAgent,
  type Profile,
  type Workspace,
} from '../../packages/agent/catalog.ts'

export const profile = z
  .object({
    id: z.union([z.literal('notes'), z.literal('vocabulary'), z.string().uuid()]),
    name: z.string().trim().min(1).max(30),
    prompt: z.string().trim().min(1).max(6000),
    rounds: z.number().int().min(1).max(3),
    tools: z.array(z.string()).max(Math.max(noteTools.length, wordTools.length)),
  })
  .strict()
  .refine(
    ({ tools, id, prompt, rounds }) =>
      new Set(tools).size === tools.length &&
      (id !== 'vocabulary' ||
        (prompt === vocabularyAgent.prompt && rounds === vocabularyAgent.rounds)) &&
      tools.every((name) =>
        (id === 'vocabulary' ? wordTools : noteTools).some((tool) => tool.id === name),
      ),
  )

export function selectedAgent(studio: Workspace | null): Profile | null {
  if (!studio) return null
  const selected = studio.agents.find((a) => a.id === studio.active)
  if (!selected || selected.id === 'vocabulary') throw new Error('便签助手不存在')
  return profile.parse(selected)
}

// Workspaces saved before the vocabulary assistant existed gain it on read.
export function withVocabulary(studio: Workspace): Workspace {
  if (studio.agents.some((a) => a.id === 'vocabulary')) return studio
  const reserved = new Set(studio.agents.map((a) => a.name))
  let name = vocabularyAgent.name
  for (let i = 2; reserved.has(name); i++) name = vocabularyAgent.name + ' ' + i
  return { ...studio, agents: [...studio.agents, { ...vocabularyAgent, name }] }
}
