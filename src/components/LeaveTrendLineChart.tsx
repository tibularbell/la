import React, { useEffect, useMemo, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CalendarPlus, RotateCcw, TrendingUp } from 'lucide-react';
import { isThaiHolidayOrWeekend, parseIsoDate } from '../lib/thaiDate';
import type { LeaveRequest } from '../types/leave';

interface LeaveTrendLineChartProps {
  leaveRequests: LeaveRequest[];
  departments: string[];
  loading: boolean;
  onCreateLeave?: () => void;
}

type MetricMode = 'count' | 'days';
type StatusScope = 'active_and_approved' | 'approved_only' | 'all';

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

interface TrendPoint {
  monthKey: string;
  shortLabel: string;
  fullLabel: string;
  totalCount: number;
  vacationCount: number;
  totalDays: number;
  vacationDays: number;
  totalValue: number;
  vacationValue: number;
}

interface CustomTrendTooltipProps {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: TrendPoint }>;
  metricMode: MetricMode;
  avgTotal: number;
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

const TrendTooltipContent: React.FC<CustomTrendTooltipProps> = ({
  active,
  payload,
  metricMode,
  avgTotal,
}) => {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  const unit = metricMode === 'count' ? 'ครั้ง' : 'วัน';
  const vacationPct =
    point.totalValue > 0 ? Math.round((point.vacationValue / point.totalValue) * 100) : 0;
  const diffFromAvg = point.totalValue - avgTotal;

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg px-3.5 py-3 text-xs min-w-[210px]">
      <div className="flex items-center justify-between gap-4 pb-2 mb-2 border-b border-slate-100 dark:border-slate-800">
        <span className="font-semibold text-slate-900 dark:text-slate-100">{point.fullLabel}</span>
        {avgTotal > 0 && point.totalValue > 0 && (
          <span
            className={`font-medium tabular-nums ${
              diffFromAvg > 0
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {diffFromAvg > 0
              ? `สูงกว่าค่าเฉลี่ย +${diffFromAvg.toFixed(1)}`
              : diffFromAvg < 0
                ? `ต่ำกว่าค่าเฉลี่ย ${diffFromAvg.toFixed(1)}`
                : 'เท่าค่าเฉลี่ย'}
          </span>
        )}
      </div>

      <div className="space-y-1.5 tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
            <span className="w-2.5 h-2.5 rounded-full bg-slate-800 dark:bg-slate-200 shrink-0" />
            <span>คำขอลาทุกประเภท</span>
          </div>
          <strong className="text-slate-900 dark:text-slate-100">
            {point.totalValue} {unit}
          </strong>
        </div>

        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
            <span className="w-2.5 h-2.5 rounded-full bg-teal-600 dark:bg-teal-400 shrink-0" />
            <span>เฉพาะลาพักผ่อน</span>
          </div>
          <strong className="text-teal-700 dark:text-teal-400">
            {point.vacationValue} {unit} ({vacationPct}%)
          </strong>
        </div>
      </div>
    </div>
  );
};

export const LeaveTrendLineChart: React.FC<LeaveTrendLineChartProps> = ({
  leaveRequests,
  departments,
  loading,
  onCreateLeave,
}) => {
  const isDark = useIsDarkTheme();
  const [metricMode, setMetricMode] = useState<MetricMode>('count');
  const [statusScope, setStatusScope] = useState<StatusScope>('active_and_approved');
  const [deptFilter, setDeptFilter] = useState<string>('all');
  const [showTotalLine, setShowTotalLine] = useState(true);
  const [showVacationLine, setShowVacationLine] = useState(true);

  const scopedRequests = useMemo(() => {
    return leaveRequests.filter((r) => {
      if (deptFilter !== 'all' && r.department !== deptFilter) return false;
      if (statusScope === 'approved_only') return r.status === 'approved';
      if (statusScope === 'active_and_approved') {
        return r.status !== 'cancelled' && r.status !== 'rejected';
      }
      return true;
    });
  }, [leaveRequests, deptFilter, statusScope]);

  const { trendData, totalSum, vacationSum, avgTotal, peakOverall, peakVacation, rangeLabel } =
    useMemo(() => {
      const anchor = new Date();
      const buckets = new Map<string, TrendPoint>();
      const orderedKeys: string[] = [];

      // Build chronological sequence for the last 12 months ending in current month
      for (let offset = 11; offset >= 0; offset--) {
        const dt = new Date(anchor.getFullYear(), anchor.getMonth() - offset, 1);
        const yyyy = dt.getFullYear();
        const mm = String(dt.getMonth() + 1).padStart(2, '0');
        const key = `${yyyy}-${mm}`;
        const beYear = yyyy + 543;
        orderedKeys.push(key);
        buckets.set(key, {
          monthKey: key,
          shortLabel: `${THAI_MONTH_SHORT[dt.getMonth()]} ${String(beYear).slice(-2)}`,
          fullLabel: `${THAI_MONTH_FULL[dt.getMonth()]} ${beYear}`,
          totalCount: 0,
          vacationCount: 0,
          totalDays: 0,
          vacationDays: 0,
          totalValue: 0,
          vacationValue: 0,
        });
      }

      for (const req of scopedRequests) {
        const startDt = parseIsoDate(req.startDate);
        if (!startDt) continue;

        const startKey = `${startDt.getFullYear()}-${String(startDt.getMonth() + 1).padStart(2, '0')}`;
        const startBucket = buckets.get(startKey);
        if (startBucket) {
          startBucket.totalCount += 1;
          if (req.leaveType === 'vacation') {
            startBucket.vacationCount += 1;
          }
        }

        const endDt = parseIsoDate(req.endDate);
        const daysNum = Number(req.workingDays) || 0;
        if (!endDt || endDt < startDt || startDt.getMonth() === endDt.getMonth()) {
          if (startBucket) {
            startBucket.totalDays += daysNum;
            if (req.leaveType === 'vacation') {
              startBucket.vacationDays += daysNum;
            }
          }
        } else {
          let attributed = false;
          const cursor = new Date(startDt.getTime());
          let guard = 0;
          while (cursor <= endDt && guard < 366) {
            if (!isThaiHolidayOrWeekend(cursor)) {
              const cKey = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`;
              const b = buckets.get(cKey);
              if (b) {
                b.totalDays += 1;
                if (req.leaveType === 'vacation') {
                  b.vacationDays += 1;
                }
                attributed = true;
              }
            }
            cursor.setDate(cursor.getDate() + 1);
            guard += 1;
          }
          if (!attributed && daysNum > 0 && startBucket) {
            startBucket.totalDays += daysNum;
            if (req.leaveType === 'vacation') {
              startBucket.vacationDays += daysNum;
            }
          }
        }
      }

      const points = orderedKeys.map((k) => {
        const pt = buckets.get(k)!;
        return {
          ...pt,
          totalValue: metricMode === 'count' ? pt.totalCount : pt.totalDays,
          vacationValue: metricMode === 'count' ? pt.vacationCount : pt.vacationDays,
        };
      });

      const sumTotal = points.reduce((s, p) => s + p.totalValue, 0);
      const sumVacation = points.reduce((s, p) => s + p.vacationValue, 0);
      const avg = sumTotal / 12;

      let topAll: TrendPoint | null = null;
      let topVac: TrendPoint | null = null;
      for (const pt of points) {
        if (pt.totalValue > 0 && (!topAll || pt.totalValue > topAll.totalValue)) {
          topAll = pt;
        }
        if (pt.vacationValue > 0 && (!topVac || pt.vacationValue > topVac.vacationValue)) {
          topVac = pt;
        }
      }

      const first = points[0];
      const last = points[points.length - 1];
      const range = first && last ? `${first.shortLabel} – ${last.shortLabel}` : '';

      return {
        trendData: points,
        totalSum: sumTotal,
        vacationSum: sumVacation,
        avgTotal: avg,
        peakOverall: topAll,
        peakVacation: topVac,
        rangeLabel: range,
      };
    }, [scopedRequests, metricMode]);

  const hasActiveFilters = deptFilter !== 'all' || statusScope !== 'active_and_approved';
  const resetFilters = () => {
    setDeptFilter('all');
    setStatusScope('active_and_approved');
    setShowTotalLine(true);
    setShowVacationLine(true);
  };

  const unitLabel = metricMode === 'count' ? 'ครั้ง' : 'วันทำการ';
  const gridStroke = isDark ? '#1e293b' : '#e2e8f0';
  const axisColor = isDark ? '#94a3b8' : '#64748b';
  const totalStroke = isDark ? '#e2e8f0' : '#0f172a';
  const vacationStroke = isDark ? '#2dd4bf' : '#0d9488';
  const avgStroke = isDark ? '#f59e0b' : '#d97706';

  return (
    <section
      aria-labelledby="leave-trend-line-heading"
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5"
    >
      {/* Header & Controls */}
      <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
            <h3
              id="leave-trend-line-heading"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              แนวโน้มปริมาณคำขอการลาย้อนหลัง 12 เดือน ({rangeLabel})
            </h3>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            ติดตามเส้นแนวโน้มการยื่นลาทั้งหมดเทียบกับการลาพักผ่อนตลอด 12 เดือนล่าสุด เพื่อระบุช่วงฤดูการลาพักผ่อนหนาแน่น
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="เลือกหน่วยงานสำหรับกราฟแนวโน้ม 12 เดือน"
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
            aria-label="ขอบเขตสถานะคำขอในกราฟแนวโน้ม"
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
            aria-label="ตัวชี้วัดกราฟแนวโน้ม"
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
              ปริมาณคำขอ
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
        </div>
      </div>

      {/* Peak Season Summary & Interactive Line Series Toggles */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-400">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 tabular-nums">
          <span>
            รวม 12 เดือน:{' '}
            <strong className="font-semibold text-slate-900 dark:text-slate-100">
              {totalSum} {unitLabel}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            เฉลี่ย:{' '}
            <strong className="font-semibold text-slate-900 dark:text-slate-100">
              {avgTotal.toFixed(1)} {unitLabel}/เดือน
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            ช่วงลาพักผ่อนสูงสุด:{' '}
            <strong className="font-semibold text-teal-700 dark:text-teal-400">
              {peakVacation ? `${peakVacation.fullLabel} (${peakVacation.vacationValue} ${unitLabel})` : '-'}
            </strong>
          </span>
          {peakOverall && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                พีคทุกประเภท:{' '}
                <strong className="font-semibold text-slate-900 dark:text-slate-100">
                  {peakOverall.fullLabel} ({peakOverall.totalValue} {unitLabel})
                </strong>
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              if (!showTotalLine || showVacationLine) setShowTotalLine((v) => !v);
            }}
            aria-pressed={showTotalLine}
            className={`px-2.5 py-1 text-xs rounded-lg border transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              showTotalLine
                ? 'bg-slate-50 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 font-medium'
                : 'bg-transparent border-slate-200/60 dark:border-slate-800 text-slate-400 dark:text-slate-500 line-through'
            }`}
          >
            <span
              className="w-3 h-0.5 rounded-full shrink-0"
              style={{ backgroundColor: totalStroke }}
            />
            <span>คำขอลาทุกประเภท ({totalSum})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (!showVacationLine || showTotalLine) setShowVacationLine((v) => !v);
            }}
            aria-pressed={showVacationLine}
            className={`px-2.5 py-1 text-xs rounded-lg border transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              showVacationLine
                ? 'bg-slate-50 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 font-medium'
                : 'bg-transparent border-slate-200/60 dark:border-slate-800 text-slate-400 dark:text-slate-500 line-through'
            }`}
          >
            <span
              className="w-3 h-0.5 rounded-full shrink-0"
              style={{ backgroundColor: vacationStroke }}
            />
            <span>เฉพาะลาพักผ่อน ({vacationSum})</span>
          </button>
        </div>
      </div>

      {/* Main Recharts Line Chart */}
      {loading ? (
        <div className="h-[300px] bg-slate-50/70 dark:bg-slate-950/40 rounded-xl border border-slate-100 dark:border-slate-800 p-6 flex flex-col justify-end">
          <div className="h-44 w-full bg-slate-200/70 dark:bg-slate-800/70 rounded-lg animate-pulse" />
        </div>
      ) : totalSum === 0 ? (
        <div className="h-[280px] flex flex-col items-center justify-center text-center px-6 bg-slate-50/50 dark:bg-slate-950/30 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 space-y-3">
          <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
            ไม่พบข้อมูลคำขอการลาในช่วง 12 เดือนล่าสุด ({rangeLabel})
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md">
            กราฟเส้นแนวโน้มจะแสดงความเคลื่อนไหวของการลาและช่วงฤดูลาพักผ่อนทันทีเมื่อมีข้อมูลคำขอในช่วง 12 เดือนล่าสุด
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            {hasActiveFilters && (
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
        <div className="w-full h-[300px] pt-1">
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <LineChart data={trendData} margin={{ top: 12, right: 16, left: -12, bottom: 4 }}>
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
                content={(tooltipProps) => (
                  <TrendTooltipContent
                    active={tooltipProps.active}
                    payload={tooltipProps.payload as ReadonlyArray<{ payload?: TrendPoint }> | undefined}
                    metricMode={metricMode}
                    avgTotal={avgTotal}
                  />
                )}
              />
              {avgTotal > 0 && showTotalLine && (
                <ReferenceLine
                  y={avgTotal}
                  stroke={avgStroke}
                  strokeDasharray="4 4"
                  strokeOpacity={0.8}
                  label={{
                    value: `เฉลี่ย ${avgTotal.toFixed(1)}`,
                    position: 'insideTopRight',
                    fill: avgStroke,
                    fontSize: 11,
                  }}
                />
              )}
              {showTotalLine && (
                <Line
                  type="monotone"
                  dataKey="totalValue"
                  name="คำขอลาทุกประเภท"
                  stroke={totalStroke}
                  strokeWidth={2.5}
                  dot={{ r: 3.5, strokeWidth: 2, fill: isDark ? '#0f172a' : '#ffffff' }}
                  activeDot={{ r: 5.5, strokeWidth: 2 }}
                />
              )}
              {showVacationLine && (
                <Line
                  type="monotone"
                  dataKey="vacationValue"
                  name="เฉพาะลาพักผ่อน"
                  stroke={vacationStroke}
                  strokeWidth={2.5}
                  dot={{ r: 3.5, strokeWidth: 2, fill: isDark ? '#0f172a' : '#ffffff' }}
                  activeDot={{ r: 5.5, strokeWidth: 2 }}
                />
              )}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
};
