import {
  AudioLines,
  Bell,
  BookMarked,
  BookOpenText,
  BookPlus,
  Bot,
  FilePenLine,
  ListPlus,
  NotebookTabs,
  Search,
} from 'lucide-react'

const icons: Record<string, typeof Bot> = {
  vocabulary: BookMarked,
  search_vocabulary: BookOpenText,
  propose_word: BookPlus,
  search_notes: Search,
  create_todo: ListPlus,
  set_reminder: Bell,
  extract: FilePenLine,
  draft: AudioLines,
  output: NotebookTabs,
  dict: BookOpenText,
}
export function Tile({ kind, small }: { kind: string; small?: boolean }) {
  const Icon = icons[kind] ?? Bot
  return (
    <span className={'st-tile ' + kind + (small ? ' mini' : '')}>
      <Icon />
    </span>
  )
}
