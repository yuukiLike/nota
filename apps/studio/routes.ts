// Web checks these hashes without loading the editor, layout engine or icons.
export const views = [
  { id: 'studio', label: '关系画布' },
  { id: 'tools', label: '工具库' },
  { id: 'vocabulary', label: '个人词库' },
  { id: 'activity', label: '运行记录' },
] as const

export const inStudio = (hash: string) => views.some((v) => hash === '#' + v.id)
