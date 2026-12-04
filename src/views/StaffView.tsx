import { useMemo, useState } from 'react'
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } from 'recharts'
import { useStaffWages, useShifts } from '../db/useTransactions'
import { useAnalytics } from '../context/AnalyticsContext'
import { useDateRangeStore } from '../store/dateRangeStore'
import { EmptyState } from '../components/ui/EmptyState'
import { formatCurrency, formatNumber } from '../utils/format'
import { StatCard } from '../components/ui/StatCard'
import { format } from 'date-fns'
import { chart } from '../lib/chartTheme'
import { upsertStaffWage } from '../db/dbUtils'
import type { SalesTransaction, StoredShift } from '../types/models'

function estimateShiftHours(txs: SalesTransaction[]): number {
  const byDate: Record<string, number[]> = {}
  for (const tx of txs) {
    const key = format(tx.date, 'yyyy-MM-dd')
    if (!byDate[key]) byDate[key] = []
    byDate[key].push(tx.hour)
  }
  let total = 0
  for (const hours of Object.values(byDate)) {
    const mn = Math.min(...hours)
    const mx = Math.max(...hours)
    total += Math.max(0.5, mx - mn + 0.5)
  }
  return total
}

function realShiftHours(shifts: StoredShift[]): number {
  let total = 0
  for (const s of shifts) {
    if (!s.endAt) continue
    const ms = s.endAt.getTime() - s.startAt.getTime()
    if (ms > 0) total += ms / 3_600_000
  }
  return total
}

export default function StaffView() {
  const { transactions, staffStats } = useAnalytics()
  const { range } = useDateRangeStore()
  const [expandedStaff, setExpandedStaff] = useState<string | null>(null)
  const [editingWage, setEditingWage] = useState<string | null>(null)
  const [wageInput, setWageInput] = useState('')
  const wages = useStaffWages()
  const shifts = useShifts()
  const wageMap = useMemo(() => new Map(wages.map(w => [w.staffName, w.hourlyWage])), [wages])
  // Revenue (staffStats/transactions) is scoped to the selected date range, so shift
  // hours must be scoped to the same window. Otherwise the real-hours path sums every
  // shift in the database against range-limited revenue, producing wildly wrong ROI.
  const shiftsInRange = useMemo(() => {
    const startMs = range.start ? range.start.getTime() : null
    const endMs = range.end ? range.end.getTime() : null
    if (startMs === null && endMs === null) return shifts
    return shifts.filter(s => {
      const ms = s.startAt.getTime()
      if (startMs !== null && ms < startMs) return false
      if (endMs !== null && ms > endMs) return false
      return true
    })
  }, [shifts, range])
  const shiftsByStaff = useMemo(() => {
    const map: Record<string, StoredShift[]> = {}
    for (const s of shiftsInRange) {
      const name = (s.staffName ?? '').trim()
      if (!name) continue
      if (!map[name]) map[name] = []
      map[name].push(s)
    }
    return map
  }, [shiftsInRange])
  const totalRevenue = useMemo(() => staffStats.reduce((s, x) => s + x.totalSales, 0), [staffStats])
  const hasAnyRealHours = useMemo(
    () => staffStats.some(s => (shiftsByStaff[s.name] ?? []).some(sh => sh.endAt)),
    [staffStats, shiftsByStaff],
  )

  const roiData = useMemo(() => {
    return staffStats.map(s => {
      const staffTxs = transactions.filter(t => (t.staffName.trim() || 'Unknown') === s.name)
      const staffShifts = shiftsByStaff[s.name] ?? []
      const real = realShiftHours(staffShifts)
      const usingReal = real > 0
      const hours = usingReal ? real : estimateShiftHours(staffTxs)
      const wage = wageMap.get(s.name) ?? null
      const wageCost = wage != null ? wage * hours : null
      const netROI = wageCost != null ? s.totalSales - wageCost : null
      const revenuePerHour = hours > 0 ? s.totalSales / hours : null
      return { ...s, hours, estimatedHours: !usingReal, wage, wageCost, netROI, revenuePerHour }
    })
  }, [staffStats, transactions, wageMap, shiftsByStaff])

  const txByStaff = useMemo(() => {
    const map: Record<string, typeof transactions> = {}
    for (const tx of transactions) {
      const name = tx.staffName.trim() || 'Unknown'
      if (!map[name]) map[name] = []
      map[name].push(tx)
    }
    for (const name of Object.keys(map)) {
      map[name].sort((a, b) => b.date.getTime() - a.date.getTime())
    }
    return map
  }, [transactions])

  if (transactions.length === 0) {
    return <EmptyState title="No data" subtitle="Import CSV data to see staff performance." />
  }

  if (staffStats.length === 0) {
    return <EmptyState title="No staff data" subtitle="No staff names found in the imported transactions." />
  }

  const chartData = [...staffStats].reverse()

  function initials(name: string) {
    if (name === 'Unknown') return '?'
    return name.split(/\s+/).map(w => w[0]?.toUpperCase() ?? '').slice(0, 2).join('')
  }

  const AVATAR_COLORS = [
    'bg-[#e3ecf9] text-[#1d3f73]', 'bg-[#e4f2e6] text-[#1f4d22]', 'bg-[#f6e8de] text-[#6b3416]', 'bg-[#e0f1f1] text-[#16494a]',
  ]

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold text-stone-100">Staff performance</h1>

      <div className="grid grid-cols-3 gap-4 kpi-strip">
        <StatCard label="Staff members" value={String(staffStats.length)} countTo={staffStats.length} format={(n) => Math.round(n).toLocaleString()} />
        <StatCard label="Total revenue" value={formatCurrency(totalRevenue)} countTo={totalRevenue} format={(n) => formatCurrency(n)} />
        <StatCard label="Total transactions" value={formatNumber(transactions.length)} countTo={transactions.length} format={(n) => Math.round(n).toLocaleString()} />
      </div>

      {staffStats.length > 0 && (
        <div className="bg-white border border-[var(--border)] rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-stone-700/50">
            <h2 className="text-base font-semibold text-stone-100">Leaderboard</h2>
          </div>
          <div className="divide-y divide-stone-700/30">
            {staffStats.map((s, i) => {
              const avg = s.transactionCount > 0 ? s.totalSales / s.transactionCount : 0
              const share = totalRevenue > 0 ? (s.totalSales / totalRevenue) * 100 : 0
              return (
                <div key={s.name} className="flex items-center gap-4 px-5 py-3">
                  <span className="w-6 text-center shrink-0">
                    <span className="text-xs tabular-nums text-stone-300">{i + 1}</span>
                  </span>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-stone-100 truncate">{s.name}</p>
                    <div className="flex items-center gap-2 mt-1">
                      <div className="h-1 bg-stone-700/60 rounded-full w-24">
                        <div className="h-1 bg-amber-500 rounded-full" style={{ width: `${share}%` }} />
                      </div>
                      <span className="text-xs text-stone-300">{share.toFixed(1)}%</span>
                    </div>
                  </div>
                  <div className="hidden sm:flex items-center gap-8 shrink-0 text-right">
                    <div>
                      <p className="text-xs text-stone-400">Revenue</p>
                      <p className="text-sm tabular-nums font-semibold text-stone-100">{formatCurrency(s.totalSales)}</p>
                    </div>
                    <div>
                      <p className="text-xs text-stone-400">Transactions</p>
                      <p className="text-sm tabular-nums text-stone-100">{formatNumber(s.transactionCount)}</p>
                    </div>
                    <div>
                      <p className="text-xs text-stone-400">Avg Sale</p>
                      <p className="text-sm tabular-nums text-stone-200">{formatCurrency(avg)}</p>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      <div className="bg-white border border-[var(--border)] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-stone-700/50 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-stone-100">Staff ROI</h2>
            <p className="text-xs text-stone-400 mt-0.5">
              {hasAnyRealHours
                ? 'Hours from Square shift data where available; estimated from transactions otherwise. Enter wage to see net ROI.'
                : 'Hours estimated from first → last transaction per shift. Enter wage to see net ROI.'}
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-stone-700/50 text-left">
                <th className="px-5 py-3 text-xs font-semibold text-stone-400">Staff</th>
                <th className="px-4 py-3 text-xs font-semibold text-stone-400 text-right">Revenue</th>
                <th className="px-4 py-3 text-xs font-semibold text-stone-400 text-right">Hours</th>
                <th className="px-4 py-3 text-xs font-semibold text-stone-400 text-right">Rev/hr</th>
                <th className="px-4 py-3 text-xs font-semibold text-stone-400 text-center">Wage/hr</th>
                <th className="px-4 py-3 text-xs font-semibold text-stone-400 text-right">Wage Cost</th>
                <th className="px-4 py-3 text-xs font-semibold text-stone-400 text-right">Net ROI</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-700/30">
              {roiData.map(s => {
                const isEditing = editingWage === s.name
                return (
                  <tr key={s.name} className="hover:bg-stone-700/20">
                    <td className="px-5 py-3 font-medium text-stone-200">{s.name}</td>
                    <td className="px-4 py-3 tabular-nums text-stone-100 text-right">{formatCurrency(s.totalSales)}</td>
                    <td className="px-4 py-3 tabular-nums text-stone-200 text-right">
                      {s.hours.toFixed(1)}h
                      {s.estimatedHours && <span className="ml-1 text-xs text-stone-400 font-sans">est.</span>}
                    </td>
                    <td className="px-4 py-3 tabular-nums text-stone-100 text-right">
                      {s.revenuePerHour != null ? formatCurrency(s.revenuePerHour) : '—'}
                    </td>
                    <td className="px-4 py-3 text-center">
                      {isEditing ? (
                        <form
                          className="flex items-center gap-1 justify-center"
                          onSubmit={async e => {
                            e.preventDefault()
                            const v = parseFloat(wageInput)
                            if (!isNaN(v) && v > 0) await upsertStaffWage(s.name, v)
                            setEditingWage(null)
                          }}
                        >
                          <input
                            autoFocus
                            type="number"
                            value={wageInput}
                            onChange={e => setWageInput(e.target.value)}
                            className="w-16 bg-stone-900 border border-amber-500/50 px-2 py-0.5 text-xs text-stone-200 tabular-nums text-right focus:outline-none focus-visible:border-amber-400"
                            placeholder="0.00"
                          />
                          <button type="submit" className="text-xs text-amber-400 hover:text-amber-300 px-1">Save</button>
                          <button type="button" onClick={() => setEditingWage(null)} className="text-xs text-stone-400 hover:text-stone-100">Cancel</button>
                        </form>
                      ) : (
                        <button
                          onClick={() => { setEditingWage(s.name); setWageInput(s.wage?.toString() ?? '') }}
                          className={`tabular-nums text-xs px-2 py-0.5 border border-transparent hover:border-[#d4d2ce] hover:bg-stone-700/40 rounded ${
                            s.wage != null ? 'text-stone-100' : 'text-stone-200 hover:text-stone-200'
                          }`}
                        >
                          {s.wage != null ? `$${s.wage.toFixed(2)}` : '+ Add'}
                        </button>
                      )}
                    </td>
                    <td className="px-4 py-3 tabular-nums text-stone-200 text-right">
                      {s.wageCost != null ? formatCurrency(s.wageCost) : '—'}
                    </td>
                    <td className="px-4 py-3 tabular-nums font-semibold text-right">
                      {s.netROI != null ? (
                        <span className={s.netROI >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                          {formatCurrency(s.netROI)}
                        </span>
                      ) : (
                        <span className="text-stone-400 text-xs">enter wage</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-white border border-[var(--border)] rounded-lg p-5">
        <h2 className="text-base font-semibold text-stone-100 mb-4">Revenue by staff member</h2>
        <ResponsiveContainer width="100%" height={Math.max(200, staffStats.length * 40)}>
          <BarChart data={chartData} layout="vertical" margin={{ top: 4, right: 60, left: 16, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke={chart.grid} />
            <XAxis
              type="number"
              tickFormatter={v => `$${(v / 1000).toFixed(0)}k`}
              tick={{ fontSize: 11, fill: chart.axis }}
            />
            <YAxis type="category" dataKey="name" tick={{ fontSize: 11, fill: chart.axis }} width={90} />
            <Tooltip formatter={(v: number) => formatCurrency(v)} contentStyle={{ background: chart.tooltipBg, border: `1px solid ${chart.tooltipBorder}`, borderRadius: 8, fontSize: 12 }} labelStyle={{ color: chart.tooltipText }} itemStyle={{ color: chart.tooltipText }} />
            <Bar dataKey="totalSales" radius={[0, 3, 3, 0]} label={{ position: 'right', formatter: (v: number) => `$${Math.round(v)}`, fontSize: 10, fill: chart.axis }}>
              {chartData.map((_, i) => (
                <Cell key={i} fill={chart.bar} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      <div className="bg-white border border-[var(--border)] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-stone-700/50">
          <h2 className="text-base font-semibold text-stone-100">Staff breakdown</h2>
          <p className="text-xs text-stone-400 mt-0.5">Click a row to see individual transactions</p>
        </div>
        <div className="divide-y divide-stone-700/40">
          {staffStats.map((staff, idx) => {
            const avg = staff.transactionCount > 0 ? staff.totalSales / staff.transactionCount : 0
            const share = totalRevenue > 0 ? (staff.totalSales / totalRevenue) * 100 : 0
            const isExpanded = expandedStaff === staff.name
            const avatarColor = AVATAR_COLORS[idx % AVATAR_COLORS.length]
            const staffTxs = txByStaff[staff.name] ?? []

            return (
              <div key={staff.name}>
                <button
                  className="w-full flex items-center gap-4 px-5 py-4 hover:bg-stone-700/50 transition-colors text-left"
                  onClick={() => setExpandedStaff(isExpanded ? null : staff.name)}
                >
                  <div className={`w-10 h-10 rounded-full ${avatarColor} flex items-center justify-center text-sm font-semibold shrink-0`}>
                    {initials(staff.name)}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="font-semibold text-stone-100 text-sm">{staff.name}</p>
                      {staff.name === 'Unknown' && (
                        <span className="text-xs px-1.5 py-0.5 bg-stone-800 text-stone-400 rounded-full">no name in CSV</span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 mt-1">
                      <div className="flex-1 h-1.5 bg-stone-800 rounded-full max-w-32">
                        <div
                          className={`h-1.5 rounded-full ${avatarColor}`}
                          style={{ width: `${share}%`, opacity: 0.7 }}
                        />
                      </div>
                      <span className="text-xs text-stone-400">{share.toFixed(1)}% of revenue</span>
                    </div>
                  </div>

                  <div className="hidden sm:flex items-center gap-8 shrink-0">
                    <div className="text-right">
                      <p className="text-xs text-stone-400">Transactions</p>
                      <p className="tabular-nums font-semibold text-sm text-stone-100">{formatNumber(staff.transactionCount)}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-xs text-stone-400">Total Sales</p>
                      <p className="tabular-nums font-semibold text-sm text-stone-100">{formatCurrency(staff.totalSales)}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-xs text-stone-400">Avg Sale</p>
                      <p className="tabular-nums text-sm text-stone-100">{formatCurrency(avg)}</p>
                    </div>
                  </div>

                  <span className="text-stone-400 text-sm shrink-0">{isExpanded ? '▲' : '▼'}</span>
                </button>

                {isExpanded && (
                  <div className="border-t border-stone-700/50 bg-stone-900">
                    <div className="px-5 py-3">
                      <p className="text-xs font-semibold text-stone-400 mb-2">
                        Recent transactions for {staff.name}
                      </p>
                      {staffTxs.length === 0 ? (
                        <p className="text-xs text-stone-400">No transactions found.</p>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="border-b border-stone-700 text-left">
                                <th className="pb-2 font-semibold text-stone-400">Date</th>
                                <th className="pb-2 font-semibold text-stone-400">Staff</th>
                                <th className="pb-2 font-semibold text-stone-400">Items</th>
                                <th className="pb-2 font-semibold text-stone-400 text-right">Amount</th>
                                <th className="pb-2 font-semibold text-stone-400">Payment</th>
                              </tr>
                            </thead>
                            <tbody>
                              {staffTxs.slice(0, 20).map(tx => (
                                <tr key={tx.transactionID} className="border-b border-stone-700/50 hover:bg-stone-800">
                                  <td className="py-1.5 tabular-nums text-stone-200">{format(tx.date, 'MMM d, yyyy h:mm a')}</td>
                                  <td className="py-1.5">
                                    <span className="font-semibold text-stone-200">{tx.staffName.trim() || 'Unknown'}</span>
                                  </td>
                                  <td className="py-1.5 text-stone-200 max-w-56 truncate">{tx.itemDescription || '—'}</td>
                                  <td className="py-1.5 tabular-nums font-semibold text-stone-100 text-right">{formatCurrency(tx.netSales)}</td>
                                  <td className="py-1.5 text-stone-200">{tx.paymentMethod || '—'}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          {staffTxs.length > 20 && (
                            <p className="text-xs text-stone-400 mt-2">Showing 20 of {staffTxs.length} transactions.</p>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
