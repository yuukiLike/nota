import { BookMarked, Boxes, History, Workflow } from 'lucide-react'

export const views = [
  { id: 'studio', label: '关系画布', icon: Workflow },
  { id: 'tools', label: '工具库', icon: Boxes },
  { id: 'vocabulary', label: '个人词库', icon: BookMarked },
  { id: 'activity', label: '运行记录', icon: History },
]
export const inStudio = (hash: string) => views.some((v) => hash === '#' + v.id)
