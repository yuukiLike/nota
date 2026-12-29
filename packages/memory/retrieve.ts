import type { Pool } from '@nota/database'
import type { Note, Search } from './types.ts'

const maxResults = 5

// Scope is fixed when the worker claims a job. The model controls only the query.
// Only original, verified notes can be evidence. Never feed a tool result back as a note.
export function searchBefore(pool: Pool, owner: string, serial: string): Search {
  return async (query, shanghaiDay) => {
    const { rows } = await pool.query<Note>(
      `SELECT id, input AS text FROM nota_runs
       WHERE owner=$1 AND serial<$2 AND verified AND state='ready'
         AND result->'events'='[]'::jsonb AND result->>'kind' IS DISTINCT FROM 'answer'
         AND strpos(lower(input), lower($3))>0
         AND ($5::timestamptz IS NULL OR (created AT TIME ZONE 'Asia/Shanghai')::date
              = ($5::timestamptz AT TIME ZONE 'Asia/Shanghai')::date)
       ORDER BY serial DESC LIMIT $4`,
      [owner, serial, query, maxResults, shanghaiDay],
    )
    return rows
  }
}

// Studio and Lab receive an explicit, ordered list of permitted sample notes.
// A missing match must never fall back to a customer's database.
export function searchSamples(samples: readonly Note[]): Search {
  return async (query) => {
    const term = query.toLowerCase()
    return samples.filter(({ text }) => text.toLowerCase().includes(term)).slice(0, maxResults)
  }
}
