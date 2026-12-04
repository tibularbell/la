import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3, CalendarPlus, RotateCcw } from 'lucide-react';
import { isThaiHolidayOrWeekend, parseIsoDate } from '../lib/thaiDate';
import { LEAVE_TYPE_LABELS } from '../types/leave';
import type { LeaveRequest, LeaveType } from '../types/leave';

interface MonthlyLeaveChartProps {
  leaveRequests: LeaveRequest[];
  fiscalYear: number;
  departments: string[];
  loading: boolean;
  onCreateLeave?: () => void;
}

type MetricMode = 'count' | 'days';
type ChartLayoutMode = 'stacked' | 'grouped';
type StatusScope = 'active_and_approved' | 'approved_only' | 'all';

interface LeaveSeriesMeta {
  key: LeaveType;
  label: string;
  lightColor: string;
  darkColor: string;
}

const LEAVE_SERIES: LeaveSeriesMeta[] = [
  { key: 'vacation', label: LEAVE_TYPE_LABELS.vacation, lightColor: '#0d9488', darkColor: '#14b8a6' },
  { key: 'sick', label: LEAVE_TYPE_LABELS.sick, lightColor: '#d97706', darkColor: '#f59e0b' },
  { key: 'personal', label: LEAVE_TYPE_LABELS.personal, lightColor: '#2563eb', darkColor: '#3b82f6' },
  { key: 'maternity', label: LEAVE_TYPE_LABELS.maternity, lightColor: '#db2777', darkColor: '#ec4899' },
  { key: 'ordination', label: LEAVE_TYPE_LABELS.ordination, lightColor: '#7c3aed', darkColor: '#8b5cf6' },
  { key: 'overseas', label: LEAVE_TYPE_LABELS.overseas, lightColor: '#0891b2', darkColor: '#06b6d4' },
  { key: 'other', label: LEAVE_TYPE_LABELS.other, lightColor: '#64748b', darkColor: '#94a3b8' },
];

const CORE_SERIES_KEYS = new Set<LeaveType>(['vacation', 'sick', 'personal']);

const THAI_MONTH_SHORT = [
  'ม.ค.',
  'ก.พ.',
  'มี.ค.',
  'เม.ย.',
  'พ.ค.',
  'มิ.ย.',
  'ก.ค.',
  'ส.ค.',
  'ก.ย.',
  'ต.ค.',
  'พ.ย.',
  'ธ.ค.',
];

const THAI_MONTH_FULL = [
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม',
];

// Thai government fiscal year order: Oct (9), Nov (10), Dec (11), Jan (0) .. Sep (8)
const FISCAL_MONTH_ORDER = [9, 10, 11, 0, 1, 2, 3, 4, 5, 6, 7, 8] as const;

interface MonthlyRow {
  monthIndex: number;
  shortLabel: string;
  fullLabel: string;
  vacation: number;
  sick: number;
  personal: number;
  maternity: number;
  ordination: number;
  overseas: number;
  other: number;
  total: number;
}

interface CustomTooltipItem {
  dataKey?: string | number;
  name?: string;
  value?: number;
  color?: string;
  payload?: MonthlyRow;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: readonly CustomTooltipItem[];
  metricMode: MetricMode;
}

function useIsDarkTheme(): boolean {
  const [isDark, setIsDark] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : false
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const sync = () => setIsDark(root.classList.contains('dark'));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  return isDark;
}

const ChartTooltipContent: React.FC<CustomTooltipProps> = ({ active, payload, metricMode }) => {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  if (!row) return null;

  const unit = metricMode === 'count' ? 'ครั้ง' : 'วัน';
  const nonZeroItems = payload
    .filter((entry) => Number(entry.value ?? 0) > 0)
    .sort((a, b) => Number(b.value ?? 0) - Number(a.value ?? 0));

  const visibleTotal = payload.reduce((sum, entry) => sum + (Number(entry.value) || 0), 0);

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg px-3.5 py-3 text-xs min-w-[200px]">
      <div className="flex items-center justify-between gap-4 pb-2 mb-2 border-b border-slate-100 dark:border-slate-800">
        <span className="font-semibold text-slate-900 dark:text-slate-100">{row.fullLabel}</span>
        <span className="font-bold text-teal-700 dark:text-teal-400 tabular-nums">
          รวม {visibleTotal} {unit}
        </span>
      </div>

      {nonZeroItems.length === 0 ? (
        <p className="text-slate-500 dark:text-slate-400">ไม่มีรายการลาในเดือนนี้</p>
      ) : (
        <div className="space-y-1.5">
          {nonZeroItems.map((item) => (
            <div key={String(item.dataKey)} className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                <span
                  className="w-2.5 h-2.5 rounded-xs shrink-0"
                  style={{ backgroundColor: item.color }}
                />
                <span>{item.name}</span>
              </div>
              <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {item.value} {unit}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const MonthlyLeaveChart: React.FC<MonthlyLeaveChartProps> = ({
  leaveRequests,
  fiscalYear,
  departments,
  loading,
  onCreateLeave,
}) => {
  const isDark = useIsDarkTheme();
  const [metricMode, setMetricMode] = useState<MetricMode>('count');
  const [layoutMode, setLayoutMode] = useState<ChartLayoutMode>('stacked');
  const [statusScope, setStatusScope] = useState<StatusScope>('active_and_approved');
  const [deptFilter, setDeptFilter] = useState<string>('all');
  const [hiddenTypes, setHiddenTypes] = useState<Set<LeaveType>>(() => new Set());

  const scopedRequests = useMemo(() => {
    return leaveRequests.filter((r) => {
      if (r.fiscalYear !== fiscalYear) return false;
      if (deptFilter !== 'all' && r.department !== deptFilter) return false;
      if (statusScope === 'approved_only') {
        return r.status === 'approved';
      }
      if (statusScope === 'active_and_approved') {
        return r.status !== 'cancelled' && r.status !== 'rejected';
      }
      return true;
    });
  }, [leaveRequests, fiscalYear, deptFilter, statusScope]);

  const presentSeriesKeys = useMemo(() => {
    const used = new Set<LeaveType>();
    for (const r of scopedRequests) {
      used.add(r.leaveType);
    }
    return LEAVE_SERIES.filter((s) => CORE_SERIES_KEYS.has(s.key) || used.has(s.key));
  }, [scopedRequests]);

  const { chartData, totalsByType, peakMonth, grandTotal } = useMemo(() => {
    const rowsByMonth = new Map<number, MonthlyRow>();

    for (const monthIndex of FISCAL_MONTH_ORDER) {
      const beYear = monthIndex >= 9 ? fiscalYear - 1 : fiscalYear;
      const shortBe = String(beYear).slice(-2);
      rowsByMonth.set(monthIndex, {
        monthIndex,
        shortLabel: `${THAI_MONTH_SHORT[monthIndex]} ${shortBe}`,
        fullLabel: `${THAI_MONTH_FULL[monthIndex]} ${beYear}`,
        vacation: 0,
        sick: 0,
        personal: 0,
        maternity: 0,
        ordination: 0,
        overseas: 0,
        other: 0,
        total: 0,
      });
    }

    const typeTotals: Record<LeaveType, number> = {
      vacation: 0,
      sick: 0,
      personal: 0,
      maternity: 0,
      ordination: 0,
      overseas: 0,
      other: 0,
    };

    for (const req of scopedRequests) {
      const startDt = parseIsoDate(req.startDate);
      if (!startDt) continue;

      if (metricMode === 'count') {
        const target = rowsByMonth.get(startDt.getMonth());
        if (target) {
          target[req.leaveType] += 1;
          typeTotals[req.leaveType] += 1;
        }
      } else {
        const endDt = parseIsoDate(req.endDate);
        if (!endDt || endDt < startDt || startDt.getMonth() === endDt.getMonth()) {
          const days = Number(req.workingDays) || 0;
          const target = rowsByMonth.get(startDt.getMonth());
          if (target) {
            target[req.leaveType] += days;
            typeTotals[req.leaveType] += days;
          }
        } else {
          // Attribute working days across spanned months for accurate monthly staffing load
          let assignedAny = false;
          const cursor = new Date(startDt.getTime());
          let guard = 0;
          while (cursor <= endDt && guard < 366) {
            if (!isThaiHolidayOrWeekend(cursor)) {
              const target = rowsByMonth.get(cursor.getMonth());
              if (target) {
                target[req.leaveType] += 1;
                typeTotals[req.leaveType] += 1;
                assignedAny = true;
              }
            }
            cursor.setDate(cursor.getDate() + 1);
            guard += 1;
          }
          if (!assignedAny && (Number(req.workingDays) || 0) > 0) {
            const days = Number(req.workingDays) || 0;
            const target = rowsByMonth.get(startDt.getMonth());
            if (target) {
              target[req.leaveType] += days;
              typeTotals[req.leaveType] += days;
            }
          }
        }
      }
    }

    const rows = FISCAL_MONTH_ORDER.map((m) => {
      const row = rowsByMonth.get(m)!;
      const visibleSum = presentSeriesKeys.reduce(
        (acc, s) => (hiddenTypes.has(s.key) ? acc : acc + row[s.key]),
        0
      );
      row.total = visibleSum;
      return row;
    });

    let topRow: MonthlyRow | null = null;
    for (const row of rows) {
      if (row.total > 0 && (!topRow || row.total > topRow.total)) {
        topRow = row;
      }
    }

    const totalSum = rows.reduce((sum, r) => sum + r.total, 0);

    return {
      chartData: rows,
      totalsByType: typeTotals,
      peakMonth: topRow,
      grandTotal: totalSum,
    };
  }, [scopedRequests, fiscalYear, metricMode, presentSeriesKeys, hiddenTypes]);

  const topLeaveType = useMemo(() => {
    let best: { meta: LeaveSeriesMeta; value: number } | null = null;
    for (const s of presentSeriesKeys) {
      if (hiddenTypes.has(s.key)) continue;
      const val = totalsByType[s.key];
      if (val > 0 && (!best || val > best.value)) {
        best = { meta: s, value: val };
      }
    }
    return best;
  }, [presentSeriesKeys, totalsByType, hiddenTypes]);

  const toggleSeries = (key: LeaveType) => {
    setHiddenTypes((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        // Keep at least one visible series
        const visibleCount = presentSeriesKeys.filter((s) => !next.has(s.key)).length;
        if (visibleCount > 1) {
          next.add(key);
        }
      }
      return next;
    });
  };

  const resetFilters = () => {
    setDeptFilter('all');
    setStatusScope('active_and_approved');
    setHiddenTypes(new Set());
  };

  const unitLabel = metricMode === 'count' ? 'ครั้ง' : 'วันทำการ';
  const gridStroke = isDark ? '#1e293b' : '#e2e8f0';
  const axisColor = isDark ? '#94a3b8' : '#64748b';
  const cursorFill = isDark ? 'rgba(30, 41, 59, 0.55)' : 'rgba(241, 245, 249, 0.8)';

  return (
    <section
      aria-labelledby="monthly-leave-chart-heading"
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5"
    >
      {/* Header & Planning Controls */}
      <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
            <h3
              id="monthly-leave-chart-heading"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              แนวโน้มประเภทการลารายเดือนสำหรับวางแผนอัตรากำลัง
            </h3>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            แสดงสถิติการยื่นขอลาแยกตามประเภทตลอดปีงบประมาณ {fiscalYear} (ต.ค. {String(fiscalYear - 1).slice(-2)} – ก.ย.{' '}
            {String(fiscalYear).slice(-2)})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="เลือกหน่วยงานสำหรับกราฟรายเดือน"
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="min-h-[40px] px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200"
          >
            <option value="all">ทุกหน่วยงานในสังกัด</option>
            {departments.map((dept) => (
              <option key={dept} value={dept}>
                {dept}
              </option>
            ))}
          </select>

          <select
            aria-label="ขอบเขตสถานะคำขอ"
            value={statusScope}
            onChange={(e) => setStatusScope(e.target.value as StatusScope)}
            className="min-h-[40px] px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200"
          >
            <option value="active_and_approved">คำขอที่มีผล (อนุมัติ + รอพิจารณา)</option>
            <option value="approved_only">เฉพาะคำขอที่อนุมัติแล้ว</option>
            <option value="all">ทุกสถานะ (รวมยกเลิก/ไม่อนุญาต)</option>
          </select>

          <div
            role="group"
            aria-label="ตัวชี้วัดกราฟ"
            className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-xl"
          >
            <button
              type="button"
              onClick={() => setMetricMode('count')}
              className={`min-h-[32px] px-3 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                metricMode === 'count'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              จำนวนคำขอ
            </button>
            <button
              type="button"
              onClick={() => setMetricMode('days')}
              className={`min-h-[32px] px-3 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                metricMode === 'days'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              จำนวนวันลา
            </button>
          </div>

          <div
            role="group"
            aria-label="รูปแบบกราฟแท่ง"
            className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-xl"
          >
            <button
              type="button"
              onClick={() => setLayoutMode('stacked')}
              className={`min-h-[32px] px-3 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                layoutMode === 'stacked'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              แท่งซ้อน
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode('grouped')}
              className={`min-h-[32px] px-3 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                layoutMode === 'grouped'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              แท่งคู่
            </button>
          </div>
        </div>
      </div>

      {/* Unboxed Planning Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-400">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 tabular-nums">
          <span>
            รวมตลอดปี:{' '}
            <strong className="font-semibold text-slate-900 dark:text-slate-100">
              {grandTotal} {unitLabel}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            เดือนที่หนาแน่นที่สุด:{' '}
            <strong className="font-semibold text-slate-900 dark:text-slate-100">
              {peakMonth ? `${peakMonth.fullLabel} (${peakMonth.total} ${unitLabel})` : '-'}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            ประเภทหลัก:{' '}
            <strong className="font-semibold text-slate-900 dark:text-slate-100">
              {topLeaveType ? `${topLeaveType.meta.label} (${topLeaveType.value} ${unitLabel})` : '-'}
            </strong>
          </span>
        </div>

        {/* Interactive Legend Filter Buttons */}
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="กรองประเภทการลาในกราฟ">
          {presentSeriesKeys.map((series) => {
            const active = !hiddenTypes.has(series.key);
            const fill = isDark ? series.darkColor : series.lightColor;
            return (
              <button
                key={series.key}
                type="button"
                onClick={() => toggleSeries(series.key)}
                aria-pressed={active}
                className={`px-2.5 py-1 text-xs rounded-lg border transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-slate-50 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 font-medium'
                    : 'bg-transparent border-slate-200/60 dark:border-slate-800 text-slate-400 dark:text-slate-500 line-through'
                }`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-xs shrink-0 transition-opacity"
                  style={{ backgroundColor: fill, opacity: active ? 1 : 0.35 }}
                />
                <span>{series.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Chart Viewport */}
      {loading ? (
        <div className="h-[320px] flex items-end gap-3 px-4 pt-8 pb-4 bg-slate-50/50 dark:bg-slate-950/40 rounded-xl border border-slate-100 dark:border-slate-800">
          {[45, 70, 55, 85, 40, 65, 90, 50, 60, 75, 48, 82].map((pct, i) => (
            <div
              key={i}
              className="flex-1 bg-slate-200 dark:bg-slate-800 rounded-t-md animate-pulse"
              style={{ height: `${pct}%` }}
            />
          ))}
        </div>
      ) : scopedRequests.length === 0 ? (
        <div className="h-[300px] flex flex-col items-center justify-center text-center px-6 bg-slate-50/50 dark:bg-slate-950/30 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 space-y-3">
          <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
            ยังไม่มีข้อมูลคำขอลาในปีงบประมาณ {fiscalYear} ตามเงื่อนไขที่เลือก
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md">
            กราฟแท่งเปรียบเทียบการลารายเดือนจะแสดงข้อมูลทันทีเมื่อมีการยื่นคำขอลา หรือเมื่อปรับตัวกรองหน่วยงานและสถานะ
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            {(deptFilter !== 'all' || statusScope !== 'active_and_approved') && (
              <button
                type="button"
                onClick={resetFilters}
                className="min-h-[40px] px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>ล้างตัวกรอง</span>
              </button>
            )}
            {onCreateLeave && (
              <button
                type="button"
                onClick={onCreateLeave}
                className="min-h-[40px] px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
              >
                <CalendarPlus className="w-3.5 h-3.5" />
                <span>ยื่นใบลาใหม่</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="w-full h-[320px] pt-1">
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <BarChart
              data={chartData}
              margin={{ top: 10, right: 12, left: -12, bottom: 4 }}
              barCategoryGap={layoutMode === 'stacked' ? '26%' : '18%'}
            >
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridStroke} />
              <XAxis
                dataKey="shortLabel"
                tick={{ fill: axisColor, fontSize: 12 }}
                axisLine={{ stroke: gridStroke }}
                tickLine={false}
                interval={0}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fill: axisColor, fontSize: 12 }}
                axisLine={false}
                tickLine={false}
                width={44}
              />
              <Tooltip
                cursor={{ fill: cursorFill }}
                content={(tooltipProps) => (
                  <ChartTooltipContent
                    active={tooltipProps.active}
                    payload={tooltipProps.payload as readonly CustomTooltipItem[] | undefined}
                    metricMode={metricMode}
                  />
                )}
              />
              {presentSeriesKeys.map((series, index) => {
                if (hiddenTypes.has(series.key)) return null;
                const fill = isDark ? series.darkColor : series.lightColor;
                const visibleSeries = presentSeriesKeys.filter((s) => !hiddenTypes.has(s.key));
                const isTopInStack =
                  layoutMode === 'stacked' &&
                  visibleSeries[visibleSeries.length - 1]?.key === series.key;

                return (
                  <Bar
                    key={`${series.key}-${index}`}
                    dataKey={series.key}
                    name={series.label}
                    stackId={layoutMode === 'stacked' ? 'leave-total' : undefined}
                    fill={fill}
                    radius={
                      layoutMode === 'grouped'
                        ? [4, 4, 0, 0]
                        : isTopInStack
                          ? [4, 4, 0, 0]
                          : [0, 0, 0, 0]
                    }
                    maxBarSize={layoutMode === 'stacked' ? 38 : 18}
                  />
                );
              })}
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
};
