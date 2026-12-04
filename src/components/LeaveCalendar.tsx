import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Printer,
  RotateCcw,
  Users,
} from 'lucide-react';
import { LEAVE_STATUS_LABELS, LEAVE_TYPE_LABELS } from '../types/leave';
import type { LeaveRequest, LeaveType, StaffPublicProfile } from '../types/leave';
import {
  formatThaiDateFull,
  formatThaiDateShort,
  formatThaiMonthYear,
  isThaiOfficialHoliday,
  toLocalIsoDate,
} from '../lib/thaiDate';

interface LeaveCalendarProps {
  staffList: StaffPublicProfile[];
  leaveRequests: LeaveRequest[];
  departments: string[];
  loading?: boolean;
  onInspectApproval: (req: LeaveRequest) => void;
  onSelectRequestForPrint: (req: LeaveRequest) => void;
}

type StatusScope = 'active_and_approved' | 'approved_only' | 'pending_only';

interface CalendarCell {
  iso: string;
  date: Date;
  dayNumber: number;
  inCurrentMonth: boolean;
  isWeekend: boolean;
  isHoliday: boolean;
  isToday: boolean;
}

interface LeaveTypeDotMeta {
  type: LeaveType;
  label: string;
  dotClass: string;
  textClass: string;
}

const LEAVE_TYPE_DOT_META: Record<LeaveType, LeaveTypeDotMeta> = {
  vacation: {
    type: 'vacation',
    label: LEAVE_TYPE_LABELS.vacation,
    dotClass: 'bg-teal-600 dark:bg-teal-400',
    textClass: 'text-teal-700 dark:text-teal-300',
  },
  sick: {
    type: 'sick',
    label: LEAVE_TYPE_LABELS.sick,
    dotClass: 'bg-amber-500 dark:bg-amber-400',
    textClass: 'text-amber-700 dark:text-amber-300',
  },
  personal: {
    type: 'personal',
    label: LEAVE_TYPE_LABELS.personal,
    dotClass: 'bg-blue-600 dark:bg-blue-400',
    textClass: 'text-blue-700 dark:text-blue-300',
  },
  maternity: {
    type: 'maternity',
    label: LEAVE_TYPE_LABELS.maternity,
    dotClass: 'bg-pink-600 dark:bg-pink-400',
    textClass: 'text-pink-700 dark:text-pink-300',
  },
  ordination: {
    type: 'ordination',
    label: LEAVE_TYPE_LABELS.ordination,
    dotClass: 'bg-violet-600 dark:bg-violet-400',
    textClass: 'text-violet-700 dark:text-violet-300',
  },
  overseas: {
    type: 'overseas',
    label: LEAVE_TYPE_LABELS.overseas,
    dotClass: 'bg-cyan-600 dark:bg-cyan-400',
    textClass: 'text-cyan-700 dark:text-cyan-300',
  },
  other: {
    type: 'other',
    label: LEAVE_TYPE_LABELS.other,
    dotClass: 'bg-slate-500 dark:bg-slate-400',
    textClass: 'text-slate-600 dark:text-slate-300',
  },
};

const LEAVE_TYPE_ORDER: LeaveType[] = [
  'vacation',
  'sick',
  'personal',
  'maternity',
  'ordination',
  'overseas',
  'other',
];

const THAI_WEEKDAYS = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'] as const;

function getCoverageTone(pct: number, onLeaveCount: number) {
  if (onLeaveCount === 0) {
    return {
      label: 'ปกติ',
      textClass: 'text-slate-600 dark:text-slate-400',
      barClass: 'bg-emerald-600 dark:bg-emerald-500',
    };
  }
  if (pct >= 80) {
    return {
      label: 'พร้อมบริการ',
      textClass: 'text-emerald-700 dark:text-emerald-400',
      barClass: 'bg-emerald-600 dark:bg-emerald-500',
    };
  }
  if (pct >= 60) {
    return {
      label: 'เฝ้าระวัง',
      textClass: 'text-amber-700 dark:text-amber-400',
      barClass: 'bg-amber-500',
    };
  }
  return {
    label: 'กำลังพลตึงตัว',
    textClass: 'text-rose-700 dark:text-rose-400',
    barClass: 'bg-rose-600 dark:bg-rose-500',
  };
}

export const LeaveCalendar: React.FC<LeaveCalendarProps> = ({
  staffList,
  leaveRequests,
  departments,
  loading = false,
  onInspectApproval,
  onSelectRequestForPrint,
}) => {
  const now = useMemo(() => new Date(), []);
  const todayIso = useMemo(() => toLocalIsoDate(now), [now]);

  const [viewYear, setViewYear] = useState<number>(now.getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(now.getMonth());
  const [selectedIso, setSelectedIso] = useState<string>(todayIso);
  const [deptFilter, setDeptFilter] = useState<string>('all');
  const [statusScope, setStatusScope] = useState<StatusScope>('active_and_approved');
  const [leaveTypeFilter, setLeaveTypeFilter] = useState<'all' | LeaveType>('all');

  const scopedRequests = useMemo(() => {
    return leaveRequests.filter((req) => {
      if (statusScope === 'approved_only') {
        if (req.status !== 'approved') return false;
      } else if (statusScope === 'pending_only') {
        if (req.status !== 'pending_verifier' && req.status !== 'pending_supervisor') return false;
      } else {
        if (req.status === 'cancelled' || req.status === 'rejected') return false;
      }
      if (deptFilter !== 'all' && req.department !== deptFilter) return false;
      if (leaveTypeFilter !== 'all' && req.leaveType !== leaveTypeFilter) return false;
      return true;
    });
  }, [leaveRequests, statusScope, deptFilter, leaveTypeFilter]);

  const scopedActiveStaff = useMemo(() => {
    return staffList.filter((s) => {
      if (!s.isActive) return false;
      if (deptFilter !== 'all' && s.department !== deptFilter) return false;
      return true;
    });
  }, [staffList, deptFilter]);

  const totalScopedStaff = scopedActiveStaff.length;

  const calendarCells = useMemo<CalendarCell[]>(() => {
    const firstOfMonth = new Date(viewYear, viewMonth, 1);
    const lastOfMonth = new Date(viewYear, viewMonth + 1, 0);
    const startOffset = firstOfMonth.getDay();
    const endOffset = 6 - lastOfMonth.getDay();
    const totalDays = startOffset + lastOfMonth.getDate() + endOffset;

    const cells: CalendarCell[] = [];
    for (let i = 0; i < totalDays; i++) {
      const dt = new Date(viewYear, viewMonth, 1 - startOffset + i);
      const iso = toLocalIsoDate(dt);
      const dayOfWeek = dt.getDay();
      cells.push({
        iso,
        date: dt,
        dayNumber: dt.getDate(),
        inCurrentMonth: dt.getMonth() === viewMonth && dt.getFullYear() === viewYear,
        isWeekend: dayOfWeek === 0 || dayOfWeek === 6,
        isHoliday: isThaiOfficialHoliday(dt),
        isToday: iso === todayIso,
      });
    }
    return cells;
  }, [viewYear, viewMonth, todayIso]);

  const leavesByDate = useMemo(() => {
    const map: Record<string, LeaveRequest[]> = {};
    for (const cell of calendarCells) {
      map[cell.iso] = [];
    }
    for (const req of scopedRequests) {
      for (const cell of calendarCells) {
        if (req.startDate <= cell.iso && req.endDate >= cell.iso) {
          map[cell.iso].push(req);
        }
      }
    }
    // Sort approved requests before pending requests for consistent dot ordering
    for (const iso of Object.keys(map)) {
      map[iso].sort((a, b) => {
        if (a.status === 'approved' && b.status !== 'approved') return -1;
        if (a.status !== 'approved' && b.status === 'approved') return 1;
        return a.leaveType.localeCompare(b.leaveType);
      });
    }
    return map;
  }, [calendarCells, scopedRequests]);

  const monthStats = useMemo(() => {
    const monthPrefix = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}`;
    const monthStartIso = `${monthPrefix}-01`;
    const monthEndIso = toLocalIsoDate(new Date(viewYear, viewMonth + 1, 0));

    const requestsInMonth = scopedRequests.filter(
      (r) => r.startDate <= monthEndIso && r.endDate >= monthStartIso
    );

    const typeCounts: Record<LeaveType, number> = {
      vacation: 0,
      sick: 0,
      personal: 0,
      maternity: 0,
      ordination: 0,
      overseas: 0,
      other: 0,
    };
    for (const req of requestsInMonth) {
      typeCounts[req.leaveType] += 1;
    }

    let peakLeaveDay: { iso: string; count: number; pct: number } | null = null;
    for (const cell of calendarCells) {
      if (!cell.inCurrentMonth || cell.isWeekend || cell.isHoliday) continue;
      const dayReqs = leavesByDate[cell.iso] ?? [];
      if (dayReqs.length === 0) continue;
      const uniqueOnLeave = new Set(dayReqs.map((r) => r.requesterUid)).size;
      const available = Math.max(0, totalScopedStaff - uniqueOnLeave);
      const pct = totalScopedStaff > 0 ? Math.round((available / totalScopedStaff) * 100) : 100;
      if (!peakLeaveDay || uniqueOnLeave > peakLeaveDay.count) {
        peakLeaveDay = { iso: cell.iso, count: uniqueOnLeave, pct };
      }
    }

    const approvedInMonth = requestsInMonth.filter((r) => r.status === 'approved').length;
    const pendingInMonth = requestsInMonth.length - approvedInMonth;

    return {
      requestCount: requestsInMonth.length,
      approvedInMonth,
      pendingInMonth,
      typeCounts,
      peakLeaveDay,
    };
  }, [scopedRequests, calendarCells, leavesByDate, totalScopedStaff, viewYear, viewMonth]);

  const selectedDayData = useMemo(() => {
    const requests =
      leavesByDate[selectedIso] ??
      scopedRequests.filter((r) => r.startDate <= selectedIso && r.endDate >= selectedIso);
    const uniqueOnLeaveUids = new Set(requests.map((r) => r.requesterUid));
    const onLeaveCount = uniqueOnLeaveUids.size;
    const availableCount = Math.max(0, totalScopedStaff - onLeaveCount);
    const coveragePct =
      totalScopedStaff > 0 ? Math.round((availableCount / totalScopedStaff) * 100) : 100;

    const selectedDateObj = new Date(`${selectedIso}T00:00:00`);
    const isWeekend =
      !Number.isNaN(selectedDateObj.getTime()) &&
      (selectedDateObj.getDay() === 0 || selectedDateObj.getDay() === 6);
    const isHoliday =
      !Number.isNaN(selectedDateObj.getTime()) && isThaiOfficialHoliday(selectedDateObj);

    const typeBreakdown = LEAVE_TYPE_ORDER.map((lt) => ({
      meta: LEAVE_TYPE_DOT_META[lt],
      count: requests.filter((r) => r.leaveType === lt).length,
    })).filter((item) => item.count > 0);

    const deptSummary = departments
      .map((dept) => {
        const deptTotal = staffList.filter((s) => s.isActive && s.department === dept).length;
        const deptLeaveUids = new Set(
          requests.filter((r) => r.department === dept).map((r) => r.requesterUid)
        );
        const deptOnLeave = deptLeaveUids.size;
        const deptAvailable = Math.max(0, deptTotal - deptOnLeave);
        const deptPct = deptTotal > 0 ? Math.round((deptAvailable / deptTotal) * 100) : 100;
        return {
          dept,
          total: deptTotal,
          onLeave: deptOnLeave,
          available: deptAvailable,
          pct: deptPct,
        };
      })
      .filter((d) => d.onLeave > 0)
      .sort((a, b) => a.pct - b.pct || b.onLeave - a.onLeave);

    return {
      requests,
      onLeaveCount,
      availableCount,
      coveragePct,
      isWeekend,
      isHoliday,
      typeBreakdown,
      deptSummary,
      fullStrengthDeptCount: Math.max(0, departments.length - deptSummary.length),
    };
  }, [leavesByDate, scopedRequests, selectedIso, totalScopedStaff, departments, staffList]);

  const handlePrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleJumpToday = () => {
    setViewYear(now.getFullYear());
    setViewMonth(now.getMonth());
    setSelectedIso(todayIso);
  };

  const handleSelectCell = (cell: CalendarCell) => {
    setSelectedIso(cell.iso);
    if (!cell.inCurrentMonth) {
      setViewYear(cell.date.getFullYear());
      setViewMonth(cell.date.getMonth());
    }
  };

  const resetFilters = () => {
    setDeptFilter('all');
    setStatusScope('active_and_approved');
    setLeaveTypeFilter('all');
  };

  const selectedTone = getCoverageTone(selectedDayData.coveragePct, selectedDayData.onLeaveCount);
  const hasActiveFilter =
    deptFilter !== 'all' || statusScope !== 'active_and_approved' || leaveTypeFilter !== 'all';

  return (
    <section
      aria-labelledby="leave-calendar-heading"
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
    >
      {/* Header & Calendar Controls */}
      <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <CalendarDays className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
            <h3
              id="leave-calendar-heading"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              ปฏิทินรวมการลารายเดือน (Leave Calendar)
            </h3>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            แสดงจุดสีตามประเภทการลาจากคำขอทั้งหมดในแต่ละวันของเดือน เพื่อให้ผู้บริหารวางแผนอัตรากำลังและผู้ปฏิบัติงานแทน
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="เลือกหน่วยงานในปฏิทิน"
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
            aria-label="เลือกสถานะคำขอในปฏิทิน"
            value={statusScope}
            onChange={(e) => setStatusScope(e.target.value as StatusScope)}
            className="min-h-[40px] px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200"
          >
            <option value="active_and_approved">อนุมัติแล้ว + รออนุมัติ</option>
            <option value="approved_only">เฉพาะที่อนุมัติแล้ว</option>
            <option value="pending_only">เฉพาะที่รออนุมัติ</option>
          </select>

          {/* Month Stepper */}
          <div className="inline-flex items-center border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 overflow-hidden">
            <button
              type="button"
              onClick={handlePrevMonth}
              aria-label="เดือนก่อนหน้า"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-3 text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap shrink-0">
              {formatThaiMonthYear(viewYear, viewMonth)}
            </span>
            <button
              type="button"
              onClick={handleNextMonth}
              aria-label="เดือนถัดไป"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={handleJumpToday}
            className="min-h-[40px] px-3.5 py-1.5 text-xs font-medium text-teal-800 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 hover:bg-teal-100 dark:hover:bg-teal-900/60 rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
          >
            วันนี้
          </button>
        </div>
      </div>

      {/* Month Overview + Interactive Colored-Dot Leave Type Legend */}
      <div className="px-4 sm:px-5 py-3 bg-slate-50/70 dark:bg-slate-800/60 border-b border-slate-100 dark:border-slate-800 space-y-2.5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 tabular-nums">
            <span>
              รายการลาในเดือนนี้{' '}
              <strong className="text-slate-900 dark:text-slate-100">
                {monthStats.requestCount}
              </strong>{' '}
              รายการ
            </span>
            <span aria-hidden="true">·</span>
            <span>
              อนุมัติแล้ว{' '}
              <strong className="text-emerald-700 dark:text-emerald-400">
                {monthStats.approvedInMonth}
              </strong>{' '}
              / รออนุมัติ{' '}
              <strong className="text-amber-700 dark:text-amber-400">
                {monthStats.pendingInMonth}
              </strong>
            </span>
            {monthStats.peakLeaveDay && (
              <>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => setSelectedIso(monthStats.peakLeaveDay!.iso)}
                  className="text-teal-800 dark:text-teal-300 hover:underline underline-offset-2 font-medium cursor-pointer"
                >
                  วันลาสูงสุด: {formatThaiDateShort(monthStats.peakLeaveDay.iso)} (
                  {monthStats.peakLeaveDay.count} คน · พร้อมปฏิบัติงาน {monthStats.peakLeaveDay.pct}
                  %)
                </button>
              </>
            )}
          </div>

          {hasActiveFilter && (
            <button
              type="button"
              onClick={resetFilters}
              className="self-start md:self-auto text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>ล้างตัวกรอง</span>
            </button>
          )}
        </div>

        {/* Interactive Colored Dot Legend */}
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="คำอธิบายและตัวกรองจุดสีตามประเภทการลา"
        >
          <button
            type="button"
            onClick={() => setLeaveTypeFilter('all')}
            aria-pressed={leaveTypeFilter === 'all'}
            className={`px-2.5 py-1 text-xs rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              leaveTypeFilter === 'all'
                ? 'bg-white dark:bg-slate-900 border-teal-600 dark:border-teal-500 text-slate-900 dark:text-slate-100 font-semibold shadow-2xs'
                : 'bg-transparent border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-white/70 dark:hover:bg-slate-900/50'
            }`}
          >
            ทุกประเภท
          </button>

          {LEAVE_TYPE_ORDER.map((lt) => {
            const meta = LEAVE_TYPE_DOT_META[lt];
            const count = monthStats.typeCounts[lt];
            const active = leaveTypeFilter === lt;
            return (
              <button
                key={lt}
                type="button"
                onClick={() => setLeaveTypeFilter((prev) => (prev === lt ? 'all' : lt))}
                aria-pressed={active}
                className={`px-2.5 py-1 text-xs rounded-lg border transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-white dark:bg-slate-900 border-teal-600 dark:border-teal-500 text-slate-900 dark:text-slate-100 font-semibold shadow-2xs'
                    : leaveTypeFilter === 'all'
                      ? 'bg-white/60 dark:bg-slate-900/50 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-900'
                      : 'bg-transparent border-slate-200/70 dark:border-slate-800 text-slate-400 dark:text-slate-500'
                }`}
              >
                <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${meta.dotClass}`} aria-hidden="true" />
                <span>{meta.label}</span>
                {count > 0 && (
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    ({count})
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Split: Monthly Calendar Grid + Selected Day Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
        {/* Left 8 Columns: Monthly Grid with Colored Dots */}
        <div className="lg:col-span-8 p-3 sm:p-5">
          {loading ? (
            <div className="grid grid-cols-7 gap-2">
              {Array.from({ length: 35 }).map((_, i) => (
                <div
                  key={i}
                  className="h-[74px] sm:h-[98px] bg-slate-100 dark:bg-slate-800 rounded-lg animate-pulse"
                />
              ))}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-7 mb-1.5">
                {THAI_WEEKDAYS.map((day, idx) => (
                  <div
                    key={day}
                    className={`py-1.5 text-center text-xs font-semibold ${
                      idx === 0 || idx === 6
                        ? 'text-slate-400 dark:text-slate-500'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {day}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-px bg-slate-200 dark:bg-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                {calendarCells.map((cell) => {
                  const dayReqs = leavesByDate[cell.iso] ?? [];
                  const uniqueOnLeave = new Set(dayReqs.map((r) => r.requesterUid)).size;
                  const available = Math.max(0, totalScopedStaff - uniqueOnLeave);
                  const pct =
                    totalScopedStaff > 0 ? Math.round((available / totalScopedStaff) * 100) : 100;
                  const tone = getCoverageTone(pct, uniqueOnLeave);
                  const isSelected = cell.iso === selectedIso;
                  const isNonWorking = cell.isWeekend || cell.isHoliday;
                  const visibleDots = dayReqs.slice(0, 6);
                  const extraDots = Math.max(0, dayReqs.length - visibleDots.length);

                  return (
                    <button
                      key={cell.iso}
                      type="button"
                      onClick={() => handleSelectCell(cell)}
                      aria-label={`${formatThaiDateFull(cell.iso)} มีการลา ${dayReqs.length} รายการ`}
                      className={`min-h-[68px] sm:min-h-[104px] p-1.5 sm:p-2 text-left flex flex-col justify-between transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 dark:focus-visible:ring-teal-500 ${
                        isSelected
                          ? 'bg-teal-50/55 dark:bg-teal-950/40 ring-2 ring-inset ring-teal-700 dark:ring-teal-500'
                          : !cell.inCurrentMonth
                            ? 'bg-slate-50/70 dark:bg-slate-950/80 hover:bg-slate-100/70 dark:hover:bg-slate-900'
                            : isNonWorking
                              ? 'bg-slate-50 dark:bg-slate-950/60 hover:bg-slate-100/80 dark:hover:bg-slate-800/70'
                              : 'bg-white dark:bg-slate-900 hover:bg-slate-50/80 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      {/* Top Row: Day Number + Leave Count / Holiday */}
                      <div className="flex items-start justify-between gap-1 w-full">
                        <span
                          className={`inline-flex items-center justify-center text-xs tabular-nums leading-none ${
                            cell.isToday
                              ? 'bg-teal-700 dark:bg-teal-600 text-white font-bold px-1.5 py-1 rounded-md'
                              : !cell.inCurrentMonth
                                ? 'text-slate-400 dark:text-slate-600 font-medium pt-0.5'
                                : isNonWorking
                                  ? 'text-slate-500 dark:text-slate-400 font-medium pt-0.5'
                                  : 'text-slate-800 dark:text-slate-200 font-semibold pt-0.5'
                          }`}
                        >
                          {cell.dayNumber}
                        </span>

                        {uniqueOnLeave > 0 ? (
                          <span
                            className={`text-[10px] sm:text-[11px] font-semibold tabular-nums leading-tight ${tone.textClass}`}
                          >
                            {uniqueOnLeave} คน
                          </span>
                        ) : cell.isHoliday && cell.inCurrentMonth ? (
                          <span className="hidden sm:inline text-[10px] text-slate-400 dark:text-slate-500">
                            หยุด
                          </span>
                        ) : null}
                      </div>

                      {/* Center/Bottom: Colored Dots by Leave Type + Concise Staff Preview */}
                      <div className="w-full mt-1.5 space-y-1">
                        {dayReqs.length > 0 && (
                          <div
                            className="flex flex-wrap items-center gap-1"
                            aria-hidden="true"
                          >
                            {visibleDots.map((req) => {
                              const dotMeta = LEAVE_TYPE_DOT_META[req.leaveType];
                              const isPending = req.status !== 'approved';
                              return (
                                <span
                                  key={req.requestId}
                                  title={`${req.requesterName} · ${dotMeta.label} (${LEAVE_STATUS_LABELS[req.status]})`}
                                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${dotMeta.dotClass} ${
                                    isPending
                                      ? 'opacity-65 ring-1 ring-offset-1 ring-slate-400 dark:ring-slate-500 dark:ring-offset-slate-900'
                                      : ''
                                  }`}
                                />
                              );
                            })}
                            {extraDots > 0 && (
                              <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums leading-none">
                                +{extraDots}
                              </span>
                            )}
                          </div>
                        )}

                        {/* Desktop 1-line Requester Summary */}
                        {dayReqs.length > 0 && (
                          <div className="hidden sm:block space-y-0.5">
                            {dayReqs.slice(0, 2).map((req) => {
                              const dotMeta = LEAVE_TYPE_DOT_META[req.leaveType];
                              return (
                                <p
                                  key={req.requestId}
                                  className="text-[11px] leading-tight text-slate-700 dark:text-slate-300 truncate"
                                  title={`${req.requesterName} (${dotMeta.label})`}
                                >
                                  {req.requesterName.split(' ')[0]}
                                  <span className="text-slate-400 dark:text-slate-500">
                                    {' '}
                                    · {dotMeta.label.replace('ขออนุญาต', '')}
                                  </span>
                                </p>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <span>จุดสีทึบ = อนุญาตแล้ว · จุดมีขอบ = รอตรวจสอบ/รออนุมัติ</span>
                <span>คลิกวันที่บนปฏิทินเพื่อดูรายชื่อผู้ลาและผู้ปฏิบัติงานแทน</span>
              </div>
            </>
          )}
        </div>

        {/* Right 4 Columns: Selected Day Detail & Staffing Coverage */}
        <div className="lg:col-span-4 p-4 sm:p-5 bg-slate-50/40 dark:bg-slate-950/40 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            {/* Selected Date Header */}
            <div className="pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {selectedDayData.isHoliday
                    ? 'วันหยุดนักขัตฤกษ์ / วันหยุดราชการ'
                    : selectedDayData.isWeekend
                      ? 'วันหยุดสุดสัปดาห์'
                      : 'วันทำการราชการ'}
                </span>
                <span className={`text-xs font-semibold ${selectedTone.textClass}`}>
                  {selectedTone.label}
                </span>
              </div>
              <h4 className="text-base font-bold text-slate-900 dark:text-slate-100 mt-1">
                {formatThaiDateFull(selectedIso)}
              </h4>
            </div>

            {/* Readiness Ratio Meter */}
            <div className="space-y-2">
              <div className="flex items-baseline justify-between text-xs">
                <span className="text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
                  <span>บุคลากรพร้อมปฏิบัติงาน</span>
                </span>
                <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                  {selectedDayData.availableCount} / {totalScopedStaff} คน (
                  {selectedDayData.coveragePct}%)
                </span>
              </div>
              <div className="h-2 w-full bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-200 ${selectedTone.barClass}`}
                  style={{ width: `${selectedDayData.coveragePct}%` }}
                />
              </div>

              {selectedDayData.typeBreakdown.length > 0 && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                  {selectedDayData.typeBreakdown.map((item) => (
                    <span key={item.meta.type} className="inline-flex items-center gap-1.5">
                      <span className={`w-2 h-2 rounded-full ${item.meta.dotClass}`} />
                      <span>
                        {item.meta.label} {item.count}
                      </span>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Department Staffing Impact on Selected Day */}
            {deptFilter === 'all' && selectedDayData.deptSummary.length > 0 && (
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  สถานะอัตรากำลังรายหน่วยงาน
                </p>
                <div className="space-y-1.5">
                  {selectedDayData.deptSummary.map((d) => {
                    const deptTone = getCoverageTone(d.pct, d.onLeave);
                    return (
                      <div
                        key={d.dept}
                        className="flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="text-slate-700 dark:text-slate-300 truncate">
                          {d.dept}
                        </span>
                        <span className={`font-medium tabular-nums shrink-0 ${deptTone.textClass}`}>
                          เหลือ {d.available}/{d.total} ({d.pct}%)
                        </span>
                      </div>
                    );
                  })}
                  {selectedDayData.fullStrengthDeptCount > 0 && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums pt-0.5">
                      และอีก {selectedDayData.fullStrengthDeptCount} หน่วยงานปฏิบัติงานครบ 100%
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Leave List for Selected Date */}
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between mb-2">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  รายชื่อผู้ลาในวันที่เลือก
                </p>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {selectedDayData.requests.length} รายการ
                </span>
              </div>

              {selectedDayData.requests.length === 0 ? (
                <div className="py-8 text-center space-y-2">
                  <CheckCircle2 className="w-6 h-6 text-emerald-600 dark:text-emerald-400 mx-auto" />
                  <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    ไม่มีรายการลาในวันที่เลือก
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    อัตรากำลังปฏิบัติงานพร้อมให้บริการเต็มจำนวน
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[380px] overflow-y-auto pr-1">
                  {selectedDayData.requests.map((req) => {
                    const dotMeta = LEAVE_TYPE_DOT_META[req.leaveType];
                    return (
                      <div key={req.requestId} className="py-3 first:pt-1 last:pb-1 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {req.requesterName}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                              {req.requesterPosition} · {req.department}
                            </p>
                          </div>
                          <span
                            className={`text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${dotMeta.textClass}`}
                          >
                            <span className={`w-2 h-2 rounded-full ${dotMeta.dotClass}`} />
                            {dotMeta.label}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                          <span>
                            {formatThaiDateShort(req.startDate)} – {formatThaiDateShort(req.endDate)}{' '}
                            · {req.workingDays} วันทำการ
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 font-medium ${
                              req.status === 'approved'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            {req.status === 'approved' ? (
                              <CheckCircle2 className="w-3 h-3" />
                            ) : (
                              <Clock className="w-3 h-3" />
                            )}
                            {LEAVE_STATUS_LABELS[req.status]}
                          </span>
                        </div>

                        <p className="text-xs text-slate-600 dark:text-slate-400">
                          ผู้ปฏิบัติงานแทน:{' '}
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            {req.substituteName || 'ไม่ได้ระบุผู้แทน'}
                          </span>
                        </p>

                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => onInspectApproval(req)}
                            className="min-h-[36px] px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>รายละเอียด</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onSelectRequestForPrint(req)}
                            className="min-h-[36px] px-2.5 py-1 text-xs font-medium text-teal-800 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 hover:bg-teal-100 dark:hover:bg-teal-900/60 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>พิมพ์ PDF</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {selectedDayData.coveragePct < 60 && selectedDayData.onLeaveCount > 0 && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-800 dark:text-rose-300 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-700 dark:text-rose-400" />
              <span>
                วันที่เลือกมีอัตรากำลังปฏิบัติงานต่ำกว่า 60% กรุณาตรวจสอบการจัดผู้ปฏิบัติงานแทนในแต่ละจุดบริการ
              </span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
