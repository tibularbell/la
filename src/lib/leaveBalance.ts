import type { LeaveRequest, LeaveType, StaffPublicProfile } from '../types/leave';

export type LeaveBalanceSeverity = 'none' | 'warning' | 'critical';

export type LeaveBalanceReason =
  | 'ok'
  | 'low_buffer'
  | 'exceeds_with_pending'
  | 'exceeds_balance'
  | 'exceeds_statutory_limit';

export interface LeaveBalanceEvaluation {
  severity: LeaveBalanceSeverity;
  reason: LeaveBalanceReason;
  title: string;
  message: string;
  totalVacationEntitlement: number;
  usedVacationDays: number;
  pendingVacationDays: number;
  availableAfterApprovedOnly: number;
  availableAfterPending: number;
  projectedVacationAfterRequest: number;
  pendingSameTypeDays: number;
  requestedVacationDays: number;
  blocksVacationSubmit: boolean;
}

interface EvaluateLeaveBalanceParams {
  staff: StaffPublicProfile;
  leaveRequests?: LeaveRequest[];
  leaveType: LeaveType;
  requestedDays: number;
  fiscalYear: number;
  overseasVacationDays?: number;
  excludeRequestId?: string;
}

export function evaluateLeaveBalance({
  staff,
  leaveRequests = [],
  leaveType,
  requestedDays,
  fiscalYear,
  overseasVacationDays = 0,
  excludeRequestId,
}: EvaluateLeaveBalanceParams): LeaveBalanceEvaluation {
  const totalVacationEntitlement =
    (Number(staff.accumulatedVacationDays) || 0) + (Number(staff.annualVacationQuota) || 0);
  const usedVacationDays = Number(staff.usedVacationDays) || 0;

  let pendingVacationDays = 0;
  let pendingSameTypeDays = 0;

  for (const req of leaveRequests) {
    if (req.requestId === excludeRequestId) continue;
    if (req.requesterUid !== staff.uid) continue;
    if (req.fiscalYear !== fiscalYear) continue;
    if (req.status !== 'pending_verifier' && req.status !== 'pending_supervisor') continue;

    const reqDays = Number(req.workingDays) || 0;
    if (req.leaveType === 'vacation') {
      pendingVacationDays += reqDays;
    }
    if (req.leaveType === leaveType) {
      pendingSameTypeDays += reqDays;
    }
  }

  const requestedVacationDays =
    leaveType === 'vacation'
      ? Math.max(0, Number(requestedDays) || 0)
      : leaveType === 'overseas'
        ? Math.max(0, Number(overseasVacationDays) || 0)
        : 0;

  const availableAfterApprovedOnly = totalVacationEntitlement - usedVacationDays;
  const availableAfterPending = availableAfterApprovedOnly - pendingVacationDays;
  const projectedVacationAfterRequest = availableAfterPending - requestedVacationDays;
  const projectedApprovedOnly = availableAfterApprovedOnly - requestedVacationDays;

  const base = {
    totalVacationEntitlement,
    usedVacationDays,
    pendingVacationDays,
    availableAfterApprovedOnly,
    availableAfterPending,
    projectedVacationAfterRequest,
    pendingSameTypeDays,
    requestedVacationDays,
  };

  if (leaveType === 'vacation' || (leaveType === 'overseas' && requestedVacationDays > 0)) {
    if (projectedApprovedOnly < 0) {
      const overDays = Math.abs(projectedApprovedOnly);
      return {
        ...base,
        severity: 'critical',
        reason: 'exceeds_balance',
        title: 'คำเตือน: จำนวนวันลาเกินสิทธิลาพักผ่อนคงเหลือ',
        message: `ขอใช้วันลาพักผ่อน ${requestedVacationDays} วัน แต่มีสิทธิคงเหลือ ${Math.max(
          0,
          availableAfterApprovedOnly
        )} วัน (เกินสิทธิ ${overDays} วัน) กรุณาปรับลดจำนวนวันลา`,
        blocksVacationSubmit: leaveType === 'vacation',
      };
    }

    if (projectedVacationAfterRequest < 0) {
      const overWithPending = Math.abs(projectedVacationAfterRequest);
      return {
        ...base,
        severity: 'warning',
        reason: 'exceeds_with_pending',
        title: 'คำเตือน: อาจเกินสิทธิวันลาพักผ่อนเมื่อรวมคำขอรออนุมัติ',
        message: `มีคำขอลาพักผ่อนรออนุมัติอยู่ ${pendingVacationDays} วัน เมื่อรวมคำขอนี้ ${requestedVacationDays} วัน จะเกินสิทธิคงเหลือ ${overWithPending} วัน`,
        blocksVacationSubmit: false,
      };
    }

    if (requestedVacationDays > 0 && projectedVacationAfterRequest === 0) {
      return {
        ...base,
        severity: 'warning',
        reason: 'low_buffer',
        title: 'แจ้งเตือน: สิทธิวันลาพักผ่อนประจำปีจะถูกใช้ครบเต็มจำนวน',
        message: `หลังคำขอนี้ วันลาพักผ่อนคงเหลือปีงบประมาณ ${fiscalYear} จะเหลือ 0 วัน`,
        blocksVacationSubmit: false,
      };
    }
  }

  if (leaveType === 'sick') {
    const projectedSick =
      (Number(staff.usedSickDays) || 0) + pendingSameTypeDays + (Number(requestedDays) || 0);
    if (projectedSick > 60) {
      return {
        ...base,
        severity: 'warning',
        reason: 'exceeds_statutory_limit',
        title: 'คำเตือน: วันลาป่วยสะสมเกินเกณฑ์ 60 วันทำการต่อปีงบประมาณ',
        message: `ยอดลาป่วยรวมคำขอนี้เท่ากับ ${projectedSick} วัน ซึ่งเกินเกณฑ์ปกติ 60 วันทำการ (ต้องแนบใบรับรองแพทย์และพิจารณาตามระเบียบ)`,
        blocksVacationSubmit: false,
      };
    }
  }

  if (leaveType === 'personal') {
    const projectedPersonal =
      (Number(staff.usedPersonalDays) || 0) + pendingSameTypeDays + (Number(requestedDays) || 0);
    if (projectedPersonal > 45) {
      return {
        ...base,
        severity: 'warning',
        reason: 'exceeds_statutory_limit',
        title: 'คำเตือน: วันลากิจส่วนตัวสะสมเกินเกณฑ์ 45 วันทำการต่อปีงบประมาณ',
        message: `ยอดลากิจส่วนตัวรวมคำขอนี้เท่ากับ ${projectedPersonal} วัน เกินสิทธิปกติ 45 วันทำการต่อปีงบประมาณ`,
        blocksVacationSubmit: false,
      };
    }
  }

  if (leaveType === 'maternity' && requestedDays > 90) {
    return {
      ...base,
      severity: 'warning',
      reason: 'exceeds_statutory_limit',
      title: 'คำเตือน: จำนวนวันลาคลอดบุตรเกินสิทธิ 90 วัน',
      message: `จำนวนวันลา ${requestedDays} วัน เกินสิทธิลาคลอดบุตร 90 วันตามระเบียบราชการ`,
      blocksVacationSubmit: false,
    };
  }

  if (leaveType === 'ordination' && requestedDays > 120) {
    return {
      ...base,
      severity: 'warning',
      reason: 'exceeds_statutory_limit',
      title: 'คำเตือน: จำนวนวันลาอุปสมบทเกินสิทธิ 120 วัน',
      message: `จำนวนวันลา ${requestedDays} วัน เกินสิทธิลาอุปสมบท 120 วันตามระเบียบราชการ`,
      blocksVacationSubmit: false,
    };
  }

  return {
    ...base,
    severity: 'none',
    reason: 'ok',
    title: '',
    message: '',
    blocksVacationSubmit: false,
  };
}
