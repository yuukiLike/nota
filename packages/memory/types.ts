// Shared by the agent and mobile client. Keep database types out of this entry.
export type Note = { id: string; text: string }
export type Search = (query: string, shanghaiDay?: Date) => Promise<Note[]>
