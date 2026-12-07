import type { Field, Item } from '../core/types'

export const fields: Field[] = [
  { key: 'kind', label: '登记类别', type: 'select', options: ['信件批', '插袋'] },
  { key: 'zone', label: '目的区', type: 'select', options: ['东巷', '中街', '西院'] },
  { key: 'quantity', label: '信件数量', type: 'number', min: 0, max: 500, unit: '封' },
  { key: 'thickness', label: '单封厚度／袋上限', type: 'number', min: 1, max: 1000, unit: 'mm', step: 0.5 },
  { key: 'occupied', label: '已有占用（插袋）', type: 'number', min: 0, max: 1000, unit: 'mm', step: 0.5 },
  { key: 'priority', label: '批次优先级', type: 'number', min: 0, max: 10 },
  { key: 'split', label: '拆分方式', type: 'select', options: ['允许拆分', '整批同袋'] },
]

const batch = (zone: string, quantity: number, thickness: number, priority: number, split: string): Item['values'] =>
  ({ kind: '信件批', zone, quantity, thickness, occupied: 0, priority, split })

const pocket = (zone: string, thickness: number, occupied: number): Item['values'] =>
  ({ kind: '插袋', zone, quantity: 0, thickness, occupied, priority: 0, split: '整批同袋' })

export const seedRecords: Item[] = [
  { id: 'PK-E1', name: '东巷一号插袋', group: '插袋', values: pocket('东巷', 100, 16), note: '旧信尚有 16 mm，晚班需留出翻手位。' },
  { id: 'PK-M1', name: '中街一号插袋', group: '插袋', values: pocket('中街', 120, 26), note: '柜门临着楼梯转角。' },
  { id: 'PK-M2', name: '中街二号插袋', group: '插袋', values: pocket('中街', 75, 10), note: '平信低槽，签收批也可同袋临放。' },
  { id: 'PK-W1', name: '西院一号插袋', group: '插袋', values: pocket('西院', 89, 12), note: '放完后仍要拉出标签角。' },
  { id: 'B-11', name: '东巷晚训通知', group: '信件批', values: batch('东巷', 9, 6, 7, '允许拆分'), note: '九份同厚训练通知，可逐封归袋。' },
  { id: 'B-12', name: '中街上门补送', group: '信件批', values: batch('中街', 5, 11, 9, '整批同袋'), note: '与签收清单同一胶套，须整体归袋。' },
  { id: 'B-14', name: '中街周报回执', group: '信件批', values: batch('中街', 12, 5.5, 5, '允许拆分'), note: '回执背页已订成固定厚度。' },
  { id: 'B-18', name: '西院物业账单', group: '信件批', values: batch('西院', 9, 7, 8, '允许拆分'), note: '急件与通知同时递出，到袋后分别登记。' },
]
