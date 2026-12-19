import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  computeDailyRevenue, computeMonthlyRevenue, computeWeeklyRevenue,
  computeProductStats, computeProductTimeSeries, computeProductTransactions, computeStaffStats,
} from '../analyticsEngine'
import { parseCSVContent } from '../csvParser'
import { generatePurchaseOrder } from '../purchaseOrderEngine'
import { buildCashReport, buildMonthlyDetailReport, computeGrossProfit } from '../reportEngine'
import { orderToTransaction } from '../squareSyncEngine'
import { buildTransactionCSV } from '../transactionExport'
import type { SquareOrder } from '../squareAPIClient'
import { stockMovementLabel } from '../../types/models'
import type { CatalogueProduct, ProductCostData, SalesTransaction, StockMovement, StoreEvent } from '../../types/models'

let seq = 0
function sale(netSales: number, itemDescription: string, over: Partial<SalesTransaction> = {}): SalesTransaction {
  const date = over.date ?? new Date(2026, 8, 15, 12)
  return {
    transactionID: `t${seq++}`, date, netSales, itemDescription, staffName: 'Ann', paymentMethod: 'CARD',
    dayOfWeek: date.getDay() + 1, hour: date.getHours(), ...over,
  }
}
const near = (actual: number | null | undefined, expected: number) =>
  assert.ok(actual != null && Math.abs(actual - expected) < 0.005, `${actual} should be ${expected}`)
const cost = (productName: string, over: Partial<ProductCostData>): ProductCostData =>
  ({ productName, unitCost: 0, casePrice: 0, unitsPerCase: 0, lastUpdated: new Date(), ...over })
const order = (over: object) =>
  orderToTransaction({ id: 'o1', created_at: '2026-09-15T12:00:00Z', ...over } as SquareOrder)

test('an item rung up twice counts every unit on the product page', () => {
  const t = [sale(8, '1 x Coke, 3 x Coke')]
  const [row] = computeProductTransactions('Coke', t)
  const [point] = computeProductTimeSeries('Coke', t, 'Daily')
  assert.equal(row.qty, 4)
  near(row.unitPrice, 2)
  near(row.total, 8)
  assert.equal(point.units, 4)
  near(point.revenue, 8)
  assert.equal(computeProductStats(t)[0].totalUnitsSold, 4)
})

test('monthly report and profit card agree on cost of goods', () => {
  const t = [sale(40, '2 x Shirt (L)'), sale(6, '3 x *Ramen')]
  const costs = [cost('Shirt', { unitCost: 8 }), cost('ramen', { casePrice: 24, unitsPerCase: 24 })]
  const card = computeGrossProfit(computeProductStats(t), costs, 46)
  const [month] = buildMonthlyDetailReport(t, {}, [], costs).rows
  near(card.cogs, 19)
  near(month.cogs, 19)
  near(month.grossMargin, 27)
})

test('a variation keeps its own cost despite different letter case', () => {
  const costs = [cost('Shirt', { unitCost: 8 }), cost('Shirt (l)', { unitCost: 12 })]
  near(computeGrossProfit(computeProductStats([sale(20, '1 x Shirt (L)')]), costs, 20).cogs, 12)
})

test('a saved cost of zero means unknown, not free', () => {
  const t = [sale(20, '1 x Shirt (L)')]
  const costs = [cost('Shirt', { unitCost: 8 }), cost('Shirt (L)', { unitCost: 0 })]
  near(computeGrossProfit(computeProductStats(t), costs, 20).cogs, 8)
  near(buildMonthlyDetailReport(t, {}, [], costs).rows[0].cogs, 8)
  const onlyZero = [cost('Shirt (L)', { unitCost: 0 })]
  assert.equal(computeGrossProfit(computeProductStats(t), onlyZero, 20).marginPct, null)
  assert.equal(buildMonthlyDetailReport(t, {}, [], onlyZero).rows[0].cogs, null)
})

test('day, week and month totals all equal net sales including refunds', () => {
  const t = [
    sale(10, '1 x Coke', { date: new Date(2026, 7, 31, 23, 59) }),
    sale(20, '1 x Chips', { date: new Date(2026, 8, 1, 0, 0) }),
    sale(-5, '', { date: new Date(2026, 8, 1, 9) }),
  ]
  for (const series of [computeDailyRevenue(t), computeWeeklyRevenue(t), computeMonthlyRevenue(t)]) {
    near(series.reduce((s, d) => s + d.revenue, 0), 25)
    assert.equal(series.reduce((s, d) => s + d.transactionCount, 0), 3)
  }
  assert.deepEqual(computeMonthlyRevenue(t).map(m => m.revenue), [10, 15])
  near(computeStaffStats(t)[0].totalSales, 25)
})

test('net profit subtracts costs, expenses and fees once', () => {
  const t = [sale(90, '10 x Coke', { grossSales: 100, discounts: -10, totalCollected: 98, fees: -3 })]
  const [m] = buildMonthlyDetailReport(
    t, {}, [{ name: 'Ad', category: 'Marketing', amount: 7, month: '2026-09' }, { name: 'Old', category: 'Misc', amount: 99, month: '2026-08' }],
    [cost('Coke', { unitCost: 2 })],
  ).rows
  assert.equal(m.hasDetailedFinancials, true)
  near(m.grossSales, 100)
  near(m.discounts, 10)
  near(m.netRevenue, 95)
  near(m.grossMargin, 70)
  near(m.opexTotal, 10)
  near(m.netProfit, 60)
})

test('cash report splits cash from card', () => {
  const r = buildCashReport([sale(10, '1 x Coke', { paymentMethod: 'CASH' }), sale(30, '1 x Chips')])
  near(r.cashRevenue, 10)
  near(r.cashRevenuePct, 25)
  near(r.totalRevenue, 40)
})

test('Square orders convert cents and subtract returns once', () => {
  near(order({ total_money: { amount: 1999 } })?.netSales, 19.99)
  near(order({ total_money: { amount: 1999 }, return_amounts: { total_money: { amount: 500 } } })?.netSales, 14.99)
  near(order({
    total_money: { amount: 1999 }, return_amounts: { total_money: { amount: 500 } }, net_amounts: { total_money: { amount: 1499 } },
  })?.netSales, 14.99)
  assert.equal(order({ created_at: 'nope' }), null)
})

test('Square line items keep quantity, variation and unit price', () => {
  const tx = order({
    total_money: { amount: 900 },
    line_items: [
      { name: 'Shirt', quantity: '2', variation_name: 'L', gross_sales_money: { amount: 600 } },
      { name: 'Coke', quantity: '1', variation_name: 'Regular', base_price_money: { amount: 300 } },
    ],
  })
  assert.equal(tx?.itemDescription, '2 x Shirt (L), 1 x Coke')
  assert.deepEqual(tx?.lineItems, [{ name: 'Shirt (L)', qty: 2, unitPrice: 3 }, { name: 'Coke', qty: 1, unitPrice: 3 }])
})

test('CSV import reads money formats and skips bad dates', () => {
  const r = parseCSVContent('Date,Net Sales,Item\n09/15/2026,"$1,234.50",Coke\n09/16/2026,($5.25),Coke\n09/17/2026,-$2.00,Coke\nbad,$9.00,Coke')
  assert.deepEqual(r.transactions.map(t => t.netSales), [1234.5, -5.25, -2])
  assert.equal(r.skipped, 1)
})

test('CSV export totals quantity, formats fees and neutralizes formulas', () => {
  const row = buildTransactionCSV([sale(8, '=1 x Coke', { lineItems: [{ name: 'Coke', qty: 4, unitPrice: 2 }], processingFee: 33 })]).split('\n')[1]
  assert.ok(row.endsWith('"4","8.00","CARD","0.33"'), row)
  assert.ok(row.includes(`"'=1 x Coke"`), row)
})

test('purchase order covers demand, stock on hand and events', () => {
  const recent = [sale(112, '56 x Coke', { date: new Date(Date.now() - 2 * 86_400_000) })]
  const stock = (quantity: number) => [{ name: 'Coke', quantity } as CatalogueProduct]
  const game = { eventType: 'Big Game', startDate: new Date(Date.now() + 5 * 86_400_000) } as StoreEvent
  const qty = (events: StoreEvent[], onHand: CatalogueProduct[]) => generatePurchaseOrder(recent, events, [], {}, 2, onHand)[0]?.recommendedQty
  assert.equal(qty([], []), 17)
  assert.equal(qty([], stock(10)), 7)
  assert.equal(qty([], stock(17)), undefined)
  assert.equal(qty([game], []), 26)
  near(generatePurchaseOrder(recent, [], [])[0].estimatedRevenue, 34)
})

test('stock movements add received units and subtract sold or wasted ones', () => {
  const delta = (fromState: string, toState: string) =>
    stockMovementLabel({ type: 'ADJUSTMENT', quantity: 3, fromState, toState } as StockMovement).delta
  assert.equal(delta('NONE', 'IN_STOCK'), 3)
  assert.equal(delta('UNLINKED_RETURN', 'IN_STOCK'), 3)
  assert.equal(delta('IN_STOCK', 'SOLD'), -3)
  assert.equal(delta('IN_STOCK', 'WASTE'), -3)
  assert.equal(stockMovementLabel({ type: 'PHYSICAL_COUNT', quantity: 9 } as StockMovement).delta, 0)
})
