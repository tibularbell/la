import React, { useEffect, useMemo, useState } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { CalendarPlus, PieChart as PieChartIcon, RotateCcw } from 'lucide-react';
import { LEAVE_TYPE_LABELS } from '../types/leave';
import type { LeaveRequest, LeaveType } from '../types/leave';

interface LeaveTypePieChartProps {
  leaveRequests: LeaveRequest[];
  fiscalYear: number;
  departments: string[];
  loading: boolean;
  onCreateLeave?: () => void;
}

type StatusScope = 'approved_only' | 'active_and_approved' | 'all';

interface LeaveTypeColorMeta {
  type: LeaveType;
  label: string;
  lightColor: string;
  darkColor: string;
}

const LEAVE_TYPE_COLORS: Record<LeaveType, LeaveTypeColorMeta> = {
  vacation: {
    type: 'vacation',
    label: LEAVE_TYPE_LABELS.vacation,
    lightColor: '#0d9488',
    darkColor: '#14b8a6',
  },
  sick: {
    type: 'sick',
    label: LEAVE_TYPE_LABELS.sick,
    lightColor: '#d97706',
    darkColor: '#f59e0b',
  },
  personal: {
    type: 'personal',
    label: LEAVE_TYPE_LABELS.personal,
    lightColor: '#2563eb',
    darkColor: '#3b82f6',
  },
  maternity: {
    type: 'maternity',
    label: LEAVE_TYPE_LABELS.maternity,
    lightColor: '#db2777',
    darkColor: '#ec4899',
  },
  ordination: {
    type: 'ordination',
    label: LEAVE_TYPE_LABELS.ordination,
    lightColor: '#7c3aed',
    darkColor: '#8b5cf6',
  },
  overseas: {
    type: 'overseas',
    label: LEAVE_TYPE_LABELS.overseas,
    lightColor: '#0891b2',
    darkColor: '#06b6d4',
  },
  other: {
    type: 'other',
    label: LEAVE_TYPE_LABELS.other,
    lightColor: '#64748b',
    darkColor: '#94a3b8',
  },
};

const LEAVE_TYPE_LIST: LeaveType[] = [
  'vacation',
  'sick',
  'personal',
  'maternity',
  'ordination',
  'overseas',
  'other',
];

interface PieSliceDatum {
  type: LeaveType;
  name: string;
  days: number;
  count: number;
  pct: number;
  color: string;
}

interface CustomPieTooltipProps {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: PieSliceDatum }>;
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

const PieTooltipContent: React.FC<CustomPieTooltipProps> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0]?.payload;
  if (!item) return null;

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg px-3.5 py-2.5 text-xs min-w-[190px]">
      <div className="flex items-center gap-2 pb-1.5 mb-1.5 border-b border-slate-100 dark:border-slate-800">
        <span
          className="w-2.5 h-2.5 rounded-full shrink-0"
          style={{ backgroundColor: item.color }}
        />
        <span className="font-semibold text-slate-900 dark:text-slate-100">{item.name}</span>
      </div>
      <div className="space-y-1 text-slate-600 dark:text-slate-300 tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span>วันลาสะสม</span>
          <strong className="text-slate-900 dark:text-slate-100">{item.days} วันทำการ</strong>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span>สัดส่วน</span>
          <strong className="text-teal-700 dark:text-teal-400">{item.pct.toFixed(1)}%</strong>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span>จำนวนคำขอ</span>
          <span>{item.count} ครั้ง</span>
        </div>
      </div>
    </div>
  );
};

export const LeaveTypePieChart: React.FC<LeaveTypePieChartProps> = ({
  leaveRequests,
  fiscalYear,
  departments,
  loading,
  onCreateLeave,
}) => {
  const isDark = useIsDarkTheme();
  const [deptFilter, setDeptFilter] = useState<string>('all');
  const [statusScope, setStatusScope] = useState<StatusScope>('approved_only');
  const [hoveredType, setHoveredType] = useState<LeaveType | null>(null);

  const scopedRequests = useMemo(() => {
    return leaveRequests.filter((r) => {
      if (r.fiscalYear !== fiscalYear) return false;
      if (deptFilter !== 'all' && r.department !== deptFilter) return false;
      if (statusScope === 'approved_only') return r.status === 'approved';
      if (statusScope === 'active_and_approved') {
        return r.status !== 'cancelled' && r.status !== 'rejected';
      }
      return true;
    });
  }, [leaveRequests, fiscalYear, deptFilter, statusScope]);

  const { chartData, allRows, totalDays, totalRequests, dominantSlice } = useMemo(() => {
    const accum = new Map<LeaveType, { days: number; count: number }>();
    for (const lt of LEAVE_TYPE_LIST) {
      accum.set(lt, { days: 0, count: 0 });
    }

    for (const req of scopedRequests) {
      const bucket = accum.get(req.leaveType);
      if (bucket) {
        bucket.days += Number(req.workingDays) || 0;
        bucket.count += 1;
      }
    }

    const sumDays = Array.from(accum.values()).reduce((s, b) => s + b.days, 0);
    const sumCount = Array.from(accum.values()).reduce((s, b) => s + b.count, 0);

    const rows: PieSliceDatum[] = LEAVE_TYPE_LIST.map((lt) => {
      const meta = LEAVE_TYPE_COLORS[lt];
      const bucket = accum.get(lt)!;
      const pct = sumDays > 0 ? (bucket.days / sumDays) * 100 : 0;
      return {
        type: lt,
        name: meta.label,
        days: bucket.days,
        count: bucket.count,
        pct,
        color: isDark ? meta.darkColor : meta.lightColor,
      };
    }).sort((a, b) => b.days - a.days || b.count - a.count);

    const nonZero = rows.filter((r) => r.days > 0);
    return {
      chartData: nonZero,
      allRows: rows,
      totalDays: sumDays,
      totalRequests: sumCount,
      dominantSlice: nonZero[0] ?? null,
    };
  }, [scopedRequests, isDark]);

  const activeSlice = useMemo(
    () => (hoveredType ? chartData.find((d) => d.type === hoveredType) ?? null : null),
    [hoveredType, chartData]
  );

  const hasFilters = deptFilter !== 'all' || statusScope !== 'approved_only';

  const resetFilters = () => {
    setDeptFilter('all');
    setStatusScope('approved_only');
  };

  return (
    <section
      aria-labelledby="leave-type-pie-heading"
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5"
    >
      {/* Header & Filters */}
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2">
            <PieChartIcon className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
            <h3
              id="leave-type-pie-heading"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              จำนวนวันลาสะสมแยกตามประเภทการลา
            </h3>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            สัดส่วนวันลาทำการสะสมในแต่ละหมวดหมู่ของปีงบประมาณ {fiscalYear} เพื่อวิเคราะห์แนวโน้มการใช้สิทธิลาของบุคลากร
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="เลือกหน่วยงานสำหรับกราฟวงกลม"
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
            aria-label="ขอบเขตสถานะคำขอสำหรับกราฟวงกลม"
            value={statusScope}
            onChange={(e) => setStatusScope(e.target.value as StatusScope)}
            className="min-h-[40px] px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200"
          >
            <option value="approved_only">เฉพาะคำขอที่อนุมัติแล้ว</option>
            <option value="active_and_approved">คำขอที่มีผล (อนุมัติ + รอพิจารณา)</option>
            <option value="all">ทุกสถานะ (รวมยกเลิก/ไม่อนุญาต)</option>
          </select>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span>
            วันลาสะสมรวม:{' '}
            <strong className="font-semibold text-slate-900 dark:text-slate-100">
              {totalDays} วันทำการ
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            จำนวนคำขอ:{' '}
            <strong className="font-semibold text-slate-900 dark:text-slate-100">
              {totalRequests} รายการ
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            ประเภทที่ใช้สิทธิ์สูงสุด:{' '}
            <strong className="font-semibold text-slate-900 dark:text-slate-100">
              {dominantSlice
                ? `${dominantSlice.name} (${dominantSlice.days} วัน · ${dominantSlice.pct.toFixed(1)}%)`
                : '-'}
            </strong>
          </span>
        </div>

        {hasFilters && (
          <button
            type="button"
            onClick={resetFilters}
            className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 inline-flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>ล้างตัวกรอง</span>
          </button>
        )}
      </div>

      {/* Main Visualization Body */}
      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center py-2">
          <div className="lg:col-span-5 flex items-center justify-center">
            <div className="w-56 h-56 rounded-full bg-slate-100 dark:bg-slate-800 animate-pulse" />
          </div>
          <div className="lg:col-span-7 space-y-3">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-9 bg-slate-100 dark:bg-slate-800 rounded-lg animate-pulse" />
            ))}
          </div>
        </div>
      ) : chartData.length === 0 ? (
        <div className="h-[280px] flex flex-col items-center justify-center text-center px-6 bg-slate-50/50 dark:bg-slate-950/30 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 space-y-3">
          <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
            ยังไม่มีวันลาสะสมในปีงบประมาณ {fiscalYear} ตามเงื่อนไขที่เลือก
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md">
            แผนภูมิวงกลมจะแสดงสัดส่วนวันลาสะสมแยกตามประเภทการลาทันทีเมื่อมีคำขอที่อนุมัติแล้ว หรือลองเปลี่ยนขอบเขตสถานะคำขอ
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            {hasFilters && (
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
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          {/* Left 5 Columns: Recharts Pie / Donut Chart */}
          <div className="lg:col-span-5 relative h-[280px] flex items-center justify-center">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <PieChart>
                <Pie
                  data={chartData}
                  dataKey="days"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={64}
                  outerRadius={106}
                  paddingAngle={chartData.length > 1 ? 2 : 0}
                  stroke={isDark ? '#0f172a' : '#ffffff'}
                  strokeWidth={2}
                  onMouseEnter={(_, idx) => {
                    const target = chartData[idx];
                    if (target) setHoveredType(target.type);
                  }}
                  onMouseLeave={() => setHoveredType(null)}
                >
                  {chartData.map((entry) => {
                    const dimmed = hoveredType !== null && hoveredType !== entry.type;
                    return (
                      <Cell
                        key={entry.type}
                        fill={entry.color}
                        fillOpacity={dimmed ? 0.35 : 1}
                        className="transition-opacity duration-150 cursor-pointer outline-none"
                      />
                    );
                  })}
                </Pie>
                <Tooltip content={<PieTooltipContent />} />
              </PieChart>
            </ResponsiveContainer>

            {/* Center Metric Callout */}
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-6">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate max-w-[116px]">
                {activeSlice ? activeSlice.name : 'รวมวันลาสะสม'}
              </span>
              <span className="text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums leading-tight mt-0.5">
                {activeSlice ? activeSlice.days : totalDays}
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {activeSlice ? `วัน (${activeSlice.pct.toFixed(1)}%)` : 'วันทำการ'}
              </span>
            </div>
          </div>

          {/* Right 7 Columns: Structured Category Breakdown Table */}
          <div className="lg:col-span-7 overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 pr-3">ประเภทการลา</th>
                  <th className="py-2.5 px-3 text-right">คำขอ</th>
                  <th className="py-2.5 px-3 text-right">วันลาสะสม</th>
                  <th className="py-2.5 pl-3 text-right w-36">สัดส่วน</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs sm:text-sm">
                {allRows.map((row) => {
                  const isHighlighted = hoveredType === row.type;
                  const isInactive = row.days === 0;
                  return (
                    <tr
                      key={row.type}
                      onMouseEnter={() => {
                        if (row.days > 0) setHoveredType(row.type);
                      }}
                      onMouseLeave={() => setHoveredType(null)}
                      className={`transition-colors ${
                        isHighlighted
                          ? 'bg-slate-50 dark:bg-slate-800/70'
                          : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                      } ${isInactive ? 'opacity-50' : ''}`}
                    >
                      <td className="py-2.5 pr-3">
                        <div className="flex items-center gap-2.5">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: row.color }}
                            aria-hidden="true"
                          />
                          <span className="font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                            {row.name}
                          </span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">
                        {row.count} ครั้ง
                      </td>
                      <td className="py-2.5 px-3 text-right font-semibold text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap">
                        {row.days} วัน
                      </td>
                      <td className="py-2.5 pl-3">
                        <div className="flex items-center justify-end gap-2">
                          <div className="hidden sm:block w-16 h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden shrink-0">
                            <div
                              className="h-full rounded-full transition-all duration-300"
                              style={{
                                width: `${row.days > 0 ? Math.max(4, row.pct) : 0}%`,
                                backgroundColor: row.color,
                              }}
                            />
                          </div>
                          <span className="w-12 text-right font-medium text-slate-700 dark:text-slate-300 tabular-nums">
                            {row.pct.toFixed(1)}%
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
};
