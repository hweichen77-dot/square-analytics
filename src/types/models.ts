export interface TransactionLineItem {
  name: string
  qty: number
  unitPrice: number
}

export interface SalesTransaction {
  id?: number
  transactionID: string
  date: Date
  netSales: number
  staffName: string
  paymentMethod: string
  itemDescription: string
  dayOfWeek: number
  hour: number
  customerID?: string
  customerName?: string
  source?: 'api' | 'csv' | 'shopify'
  lineItems?: TransactionLineItem[]
  grossSales?: number
  discounts?: number
  serviceCharges?: number
  partialRefunds?: number
  totalCollected?: number
  fees?: number
  netTotal?: number
  processingFee?: number
  paymentSourceType?: string
  cardBrand?: string
  cardLastFour?: string
  cardFingerprint?: string
  loyaltySpend?: number
}

export interface StoredRefund {
  id?: number
  refundId: string
  paymentId?: string
  amount: number
  currency: string
  status: string
  createdAt: Date
  reason?: string
}

export interface StoredShift {
  id?: number
  shiftId: string
  teamMemberId?: string
  staffName: string
  startAt: Date
  endAt?: Date
  locationId?: string
  hourlyWage?: number
}

export const OPEX_CATEGORIES = [
  'Store Equipment',
  'Marketing',
  'Misc',
  'Employee Expenses',
  'Gift Cards',
  'Service Charge',
  'Other',
] as const

export type OpexCategory = typeof OPEX_CATEGORIES[number]

export interface OpexEntry {
  id?: number
  name: string
  category: OpexCategory | string
  amount: number
  month: string
  notes?: string
}

export interface CategoryOverride {
  id?: number
  productName: string
  category: string
}

export interface RestockLog {
  id?: number
  productName: string
  date: Date
  quantity: number
  notes: string
}

export interface ProductCostData {
  id?: number
  productName: string
  unitCost: number
  casePrice: number
  unitsPerCase: number
  lastUpdated: Date
}

export interface StoreEvent {
  id?: number
  name: string
  startDate: Date
  endDate: Date
  eventType: string
  notes: string
}

export interface ProductBundle {
  id?: number
  name: string
  productNames: string[]
  bundlePrice: number
  createdDate: Date
  notes: string
}

export interface CatalogueProduct {
  id?: number
  name: string
  itemName: string
  variationName: string
  sku: string
  price: number | null
  category: string
  taxable: boolean
  enabled: boolean
  quantity: number | null
  importedAt: Date
  squareItemID: string
  unitCost?: number | null
  vendorName?: string
  vendorCode?: string
  description?: string
  gtin?: string
  trackInventory?: boolean
  sellable?: boolean
  stockable?: boolean
  stockAlertEnabled?: boolean
  stockAlertCount?: number | null
  itemType?: string
  unitType?: string
  squareParentItemID?: string
  lastSyncedAt?: Date
}

export type StockMovementType = 'ADJUSTMENT' | 'PHYSICAL_COUNT'

export interface StockMovement {
  id?: number
  changeId: string
  productName: string
  catalogObjectId: string
  type: StockMovementType
  fromState?: string
  toState?: string
  quantity: number
  occurredAt: Date
  source?: string
  staffName?: string
}

export function stockMovementLabel(m: StockMovement): { label: string; delta: number } {
  if (m.type === 'PHYSICAL_COUNT') return { label: 'Recount', delta: 0 }

  const from = m.fromState ?? 'NONE'
  const to = m.toState ?? 'NONE'
  const incoming = to === 'IN_STOCK'
  const outgoing = from === 'IN_STOCK'

  const OUT_LABELS: Record<string, string> = {
    SOLD: 'Sold',
    SOLD_ONLINE: 'Sold online',
    WASTE: 'Waste',
    IN_TRANSIT_TO: 'Transferred out',
    RESERVED_FOR_SALE: 'Reserved',
    NONE: 'Removed',
  }
  const IN_LABELS: Record<string, string> = {
    NONE: 'Received',
    RECEIVED_FROM_VENDOR: 'Received',
    ORDERED_FROM_VENDOR: 'Received',
    RETURNED_BY_CUSTOMER: 'Customer return',
    UNLINKED_RETURN: 'Customer return',
    IN_TRANSIT_TO: 'Transferred in',
    WASTE: 'Waste reversed',
  }

  if (incoming && !outgoing) return { label: IN_LABELS[from] ?? 'Stock in', delta: m.quantity }
  if (outgoing && !incoming) return { label: OUT_LABELS[to] ?? 'Stock out', delta: -m.quantity }
  return { label: 'Adjustment', delta: 0 }
}

export function splitItemVariation(name: string): { itemName: string; variationName: string } {
  const s = String(name ?? '')
  const match = s.match(/^(.+)\s+\((.+)\)$/)
  if (match) return { itemName: match[1].trim(), variationName: match[2].trim() }
  return { itemName: s.trim(), variationName: 'Regular' }
}

export interface ProductItem {
  name: string
  qty: number
}

function stripLeadingAsterisk(name: string): string {
  return name.startsWith('*') ? name.slice(1).trim() : name
}

function parseCSVLine(line: string): string[] {
  const result: string[] = []
  let current = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"'
        i++
      } else {
        inQuotes = !inQuotes
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }
  result.push(current.trim())
  return result
}

export function parseProductItems(description: string): ProductItem[] {
  if (!description.trim()) return []
  const hasQtyPrefix = /^\s*\d+\s*[xX]\s+/.test(description)
  const parts = hasQtyPrefix
    ? description.split(/,\s*(?=\d+\s*[xX]\s+)/)
    : parseCSVLine(description)
  return parts.flatMap(part => {
    const trimmed = part.trim()
    const match = trimmed.match(/^(\d+)\s*[xX]\s+(.+)$/i)
    if (match) return [{ qty: parseInt(match[1], 10), name: stripLeadingAsterisk(match[2].trim()) }]
    if (trimmed) return [{ qty: 1, name: stripLeadingAsterisk(trimmed) }]
    return []
  })
}

export function splitProducts(description: string): string[] {
  return parseProductItems(description).map(i => i.name)
}

export function effectiveUnitCost(cost: ProductCostData): number {
  if ((cost.casePrice ?? 0) > 0 && (cost.unitsPerCase ?? 0) > 0) {
    return cost.casePrice / cost.unitsPerCase
  }
  return cost.unitCost ?? 0
}

export function buildCostLookup(costData: ProductCostData[]): (name: string) => number | null {
  const byName = new Map<string, number>()
  const byNameLower = new Map<string, number>()
  for (const c of costData) {
    const cost = effectiveUnitCost(c)
    if (!(cost > 0)) continue
    byName.set(c.productName, cost)
    byNameLower.set(c.productName.toLowerCase().trim(), cost)
  }
  function base(n: string) {
    if (!n.endsWith(')')) return n
    const idx = n.lastIndexOf('(')
    return idx >= 0 ? n.slice(0, idx).trimEnd() || n : n
  }
  function strip(n: string) { return n.startsWith('*') ? n.slice(1).trim() : n }
  return name => {
    const stripped = strip(name)
    const candidates = [name, base(name), stripped, base(stripped)]
    for (const c of candidates) {
      const cost = byName.get(c) ?? byNameLower.get(c.toLowerCase().trim())
      if (cost !== undefined) return cost
    }
    return null
  }
}

export function lookupUnitCost(name: string, costData: ProductCostData[]): number | null {
  return buildCostLookup(costData)(name)
}

export interface StaffWage {
  id?: number
  staffName: string
  hourlyWage: number
}

export const EVENT_TYPES = [
  'Big Game', 'Holiday', 'Long Weekend', 'Payday', 'Local Event', 'Promotion', 'Custom',
] as const

export function eventColor(type: string): string {
  const map: Record<string, string> = {
    'Big Game': 'teal',
    'Holiday': 'green',
    'Long Weekend': 'blue',
    'Payday': 'orange',
    'Local Event': 'purple',
    'Promotion': 'red',
  }
  return map[type] ?? 'gray'
}
