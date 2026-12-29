import { compact } from './intent.ts'
import type { Note } from './types.ts'

export function stockQuestion(input: string) {
  const text = compact(input)
  if (/只记|待办|提醒|通知我/.test(text)) return
  const question = text.match(
    /^(.{0,30}?)还?剩[下了]?多少斤?[?。,.]*(?:赚了?|毛利有?)多少[钱元]?[?。,.]*$/u,
  )
  if (!question) return
  const today = question[1].match(/^(?:请|帮我|查一下|算一下)*(?:今天|今日)([\p{Script=Han}]{1,12})$/u)
  return { product: today?.[1] }
}

// One completed purchase and one sale in whole 斤. Reject extra clauses,
// approximate amounts or other dates instead of inferring a price or batch.
function trade(note: Note, product: string) {
  if (/\p{Nd}\s+\p{Nd}/u.test(note.text)) return
  const text = compact(note.text)
  // Bounds keep both the price in cents and weight × price within safe integers.
  const match = text.match(
    /^(?:今天|今日|刚刚|刚才)?([\p{Script=Han}]{1,20})([1-9]\d{0,6})斤([\p{Script=Han}]{1,12}),?每斤(0|[1-9]\d{0,5})(?:\.(\d{1,2}))?元[。.]?$/u,
  )
  if (!match) return
  const [, action, weight, item, yuan, fraction = ''] = match
  if (item !== product || /约|大概|差不多|没|不|未|昨天|明天|前天|后天|可能|预计|改|退/.test(action))
    return
  const sale = /^(?:卖给[\p{Script=Han}]{1,12}|卖出?了?)$/u.test(action)
  if (!sale && !/^(?:从[\p{Script=Han}]{1,12})?(?:收购?|买入?|进货?)了?$/u.test(action)) return
  const cents = Number(yuan) * 100 + Number(fraction.padEnd(2, '0'))
  if (!cents) return
  return { sale, weight: Number(weight), cents }
}

export function stockSummary(product: string, hits: Note[]) {
  const trades = hits.map((note) => trade(note, product))
  const purchase = trades.find((entry) => entry && !entry.sale)
  const sale = trades.find((entry) => entry?.sale)
  if (hits.length !== 2 || !purchase || !sale)
    return `请核对今天同一批${product}的收货和销售记录。分别收了、卖了多少斤，每斤各多少元？`
  if (sale.weight > purchase.weight)
    return `今天${product}的销量超过了收货量。请核对是否有期初库存或其他进货。`

  const income = sale.weight * sale.cents
  const cost = sale.weight * purchase.cents
  return (
    `仅按今天这两条${product}记录，收了 ${purchase.weight} 斤，卖出 ${sale.weight} 斤，还剩 ${purchase.weight - sale.weight} 斤。` +
    `销售收入 ${income / 100} 元，已售成本 ${cost / 100} 元，毛利 ${(income - cost) / 100} 元，未扣运费等其他费用。`
  )
}
