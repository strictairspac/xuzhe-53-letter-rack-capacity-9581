import type { Field, Scenario } from '../core/types'

export const controls: Field[] = [
  { key: 'clearance', label: '每袋留手空间', type: 'number', min: 0, max: 150, unit: 'mm' },
  { key: 'extra', label: '每袋额外占用', type: 'number', min: 0, max: 150, unit: 'mm' },
  { key: 'overflow', label: '异区格口', type: 'select', options: ['按本区归袋', '允许标记借位'] },
  { key: 'reserve', label: '借位须保留', type: 'number', min: 0, max: 150, unit: 'mm' },
]

export const scenarios: Scenario[] = [
  { name: '正常晚班', description: '各批仅使用本目的区插袋。', values: { clearance: 8, extra: 0, overflow: '按本区归袋', reserve: 10 } },
  { name: '纸盒加占', description: '每袋多占 18 mm，先核对需要回台复点的信。', values: { clearance: 8, extra: 18, overflow: '按本区归袋', reserve: 10 } },
  { name: '允许暂借西柜', description: '格口可借用，给原区至少留下 12 mm。', values: { clearance: 14, extra: 8, overflow: '允许标记借位', reserve: 12 } },
]
