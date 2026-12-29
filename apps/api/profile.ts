import { z } from 'zod'
import { noteTools, type Profile, type Workspace } from '../../packages/agent/catalog.ts'

export const profile = z
  .object({
    id: z.union([z.literal('notes'), z.string().uuid()]),
    name: z.string().trim().min(1).max(30),
    prompt: z.string().trim().min(1).max(6000),
    rounds: z.number().int().min(1).max(3),
    tools: z.array(z.string()).max(noteTools.length),
  })
  .strict()
  .refine(
    ({ tools }) =>
      new Set(tools).size === tools.length &&
      tools.every((id) => noteTools.some((tool) => tool.id === id)),
  )

export function selectedAgent(studio: Workspace | null): Profile | null {
  if (!studio) return null
  const selected = studio.agents.find((a) => a.id === studio.active)
  if (!selected) throw new Error('便签助手不存在')
  return profile.parse(selected)
}
