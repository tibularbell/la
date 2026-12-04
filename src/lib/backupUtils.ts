import {
  DEFAULT_SYSTEM_SETTINGS,
  LEAVE_STATUS_LABELS,
  LEAVE_TYPE_LABELS,
  MAX_LENGTHS,
} from '../types/leave';
import type {
  BackupLeaveBundle,
  EmploymentType,
  LeaveRequest,
  LeaveRequestPrivateDetails,
  LeaveStatus,
  LeaveType,
  StaffPrivatePII,
  StaffPublicProfile,
  StaffRole,
  SystemBackupArchive,
  SystemSettings,
} from '../types/leave';

export const VALID_FIRESTORE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
export const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const VALID_EMPLOYMENT_TYPES: EmploymentType[] = [
  'ข้าราชการ',
  'พนักงานราชการ',
  'ลูกจ้างประจำ',
  'พนักงานกระทรวงสาธารณสุข',
  'ลูกจ้างชั่วคราว',
];

const VALID_ROLES: StaffRole[] = ['staff', 'verifier', 'supervisor', 'executive', 'admin'];

const VALID_LEAVE_TYPES: LeaveType[] = [
  'vacation',
  'sick',
  'personal',
  'maternity',
  'ordination',
  'overseas',
  'other',
];

const VALID_LEAVE_STATUSES: LeaveStatus[] = [
  'pending_verifier',
  'pending_supervisor',
  'approved',
  'rejected',
  'cancelled',
];

export async function computeSha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const hashBuffer = await crypto.subtle.digest('SHA-256', bytes);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

function stripTimestamps<T extends Record<string, unknown>>(obj: T): Omit<T, 'createdAt' | 'updatedAt'> {
  const copy = { ...obj };
  delete copy.createdAt;
  delete copy.updatedAt;
  return copy as Omit<T, 'createdAt' | 'updatedAt'>;
}

export async function buildBackupArchive(params: {
  exportedBy: { uid: string; name: string; email: string };
  systemSettings: SystemSettings | null;
  staffDirectory: StaffPublicProfile[];
  staffPrivate: StaffPrivatePII[];
  leaveBundles: Array<{
    request: LeaveRequest;
    privateDetails: LeaveRequestPrivateDetails | null;
  }>;
}): Promise<SystemBackupArchive> {
  const exportedAt = new Date().toISOString();

  const cleanSettings = params.systemSettings
    ? stripTimestamps(params.systemSettings as unknown as Record<string, unknown>)
    : null;
  const cleanStaffDir = params.staffDirectory.map((s) =>
    stripTimestamps(s as unknown as Record<string, unknown>)
  ) as Array<Omit<StaffPublicProfile, 'createdAt' | 'updatedAt'>>;
  const cleanStaffPrivate = params.staffPrivate.map((p) =>
    stripTimestamps(p as unknown as Record<string, unknown>)
  ) as Array<Omit<StaffPrivatePII, 'updatedAt'>>;
  const cleanLeaves: BackupLeaveBundle[] = params.leaveBundles.map(({ request, privateDetails }) => ({
    request: {
      ...(stripTimestamps(request as unknown as Record<string, unknown>) as Omit<
        LeaveRequest,
        'createdAt' | 'updatedAt'
      >),
      createdAtIso: request.createdAt ? request.createdAt.toDate().toISOString() : undefined,
      updatedAtIso: request.updatedAt ? request.updatedAt.toDate().toISOString() : undefined,
    },
    privateDetails: privateDetails
      ? (stripTimestamps(privateDetails as unknown as Record<string, unknown>) as Omit<
          LeaveRequestPrivateDetails,
          'updatedAt'
        >)
      : null,
  }));

  const data: SystemBackupArchive['data'] = {
    systemSettings: cleanSettings as Omit<SystemSettings, 'updatedAt'> | null,
    staffDirectory: cleanStaffDir,
    staffPrivate: cleanStaffPrivate,
    leaveRequests: cleanLeaves,
  };

  const counts: SystemBackupArchive['counts'] = {
    staffDirectory: cleanStaffDir.length,
    staffPrivate: cleanStaffPrivate.length,
    leaveRequests: cleanLeaves.length,
    systemSettings: cleanSettings ? 1 : 0,
  };

  const canonical = JSON.stringify({
    schemaVersion: 'donphut-leave-v1',
    exportedAt,
    counts,
    data,
  });
  const checksumSha256 = await computeSha256Hex(canonical);

  return {
    schemaVersion: 'donphut-leave-v1',
    exportedAt,
    exportedBy: params.exportedBy,
    checksumSha256,
    counts,
    data,
  };
}

export async function verifyBackupArchive(rawText: string): Promise<{
  validStructure: boolean;
  checksumValid: boolean;
  archive: SystemBackupArchive | null;
  error?: string;
}> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      validStructure: false,
      checksumValid: false,
      archive: null,
      error: 'ไฟล์ไม่ใช่รูปแบบ JSON ที่ถูกต้อง',
    };
  }

  if (!parsed || typeof parsed !== 'object') {
    return {
      validStructure: false,
      checksumValid: false,
      archive: null,
      error: 'โครงสร้างข้อมูลในไฟล์ไม่ถูกต้อง',
    };
  }

  const obj = parsed as Partial<SystemBackupArchive>;
  if (
    obj.schemaVersion !== 'donphut-leave-v1' ||
    !obj.exportedAt ||
    !obj.counts ||
    !obj.data ||
    !Array.isArray(obj.data.staffDirectory) ||
    !Array.isArray(obj.data.staffPrivate) ||
    !Array.isArray(obj.data.leaveRequests)
  ) {
    return {
      validStructure: false,
      checksumValid: false,
      archive: null,
      error: 'ไฟล์สำรองข้อมูลไม่ตรงกับรูปแบบระบบ สสอ.ดอนพุด (donphut-leave-v1)',
    };
  }

  const canonical = JSON.stringify({
    schemaVersion: obj.schemaVersion,
    exportedAt: obj.exportedAt,
    counts: obj.counts,
    data: obj.data,
  });
  const computed = await computeSha256Hex(canonical);
  const checksumValid = typeof obj.checksumSha256 === 'string' && computed === obj.checksumSha256;

  return {
    validStructure: true,
    checksumValid,
    archive: obj as SystemBackupArchive,
  };
}

export interface RestoreDryRunSummary {
  hasSettings: boolean;
  staffToCreate: number;
  staffToUpdate: number;
  staffSkipped: number;
  staffPrivateValid: number;
  staffToDeleteInReplace: number;
  leavesToCreate: number;
  leavesToUpdate: number;
  leavesSkipped: number;
  leavesToDeleteInReplace: number;
}

export function analyzeRestorePlan(params: {
  archive: SystemBackupArchive;
  existingStaffUids: Set<string>;
  existingLeaveIds: Set<string>;
  currentAdminUid: string;
  restoreSettings: boolean;
  restoreStaff: boolean;
  restoreLeaves: boolean;
  mode: 'merge' | 'replace';
}): RestoreDryRunSummary {
  const {
    archive,
    existingStaffUids,
    existingLeaveIds,
    currentAdminUid,
    restoreSettings,
    restoreStaff,
    restoreLeaves,
    mode,
  } = params;

  let staffToCreate = 0;
  let staffToUpdate = 0;
  let staffSkipped = 0;
  let staffPrivateValid = 0;

  const archiveStaffUids = new Set<string>();
  const projectedStaffUids = new Set<string>(mode === 'merge' ? existingStaffUids : [currentAdminUid]);

  if (restoreStaff) {
    for (const s of archive.data.staffDirectory) {
      if (!s || typeof s.uid !== 'string' || !VALID_FIRESTORE_ID_REGEX.test(s.uid)) {
        staffSkipped += 1;
        continue;
      }
      archiveStaffUids.add(s.uid);
      projectedStaffUids.add(s.uid);
      if (existingStaffUids.has(s.uid)) {
        staffToUpdate += 1;
      } else {
        staffToCreate += 1;
      }
    }

    for (const p of archive.data.staffPrivate) {
      if (
        p &&
        typeof p.uid === 'string' &&
        VALID_FIRESTORE_ID_REGEX.test(p.uid) &&
        typeof p.email === 'string' &&
        p.email.trim().length >= 3
      ) {
        staffPrivateValid += 1;
      }
    }
  } else {
    existingStaffUids.forEach((uid) => projectedStaffUids.add(uid));
  }

  let staffToDeleteInReplace = 0;
  if (restoreStaff && mode === 'replace') {
    existingStaffUids.forEach((uid) => {
      if (uid !== currentAdminUid && !archiveStaffUids.has(uid)) {
        staffToDeleteInReplace += 1;
      }
    });
  }

  let leavesToCreate = 0;
  let leavesToUpdate = 0;
  let leavesSkipped = 0;
  const archiveLeaveIds = new Set<string>();

  if (restoreLeaves) {
    for (const bundle of archive.data.leaveRequests) {
      const r = bundle?.request;
      if (
        !r ||
        typeof r.requestId !== 'string' ||
        !VALID_FIRESTORE_ID_REGEX.test(r.requestId) ||
        typeof r.requesterUid !== 'string' ||
        !projectedStaffUids.has(r.requesterUid) ||
        typeof r.startDate !== 'string' ||
        !ISO_DATE_REGEX.test(r.startDate) ||
        typeof r.endDate !== 'string' ||
        !ISO_DATE_REGEX.test(r.endDate)
      ) {
        leavesSkipped += 1;
        continue;
      }
      archiveLeaveIds.add(r.requestId);
      if (existingLeaveIds.has(r.requestId)) {
        leavesToUpdate += 1;
      } else {
        leavesToCreate += 1;
      }
    }
  }

  let leavesToDeleteInReplace = 0;
  if (restoreLeaves && mode === 'replace') {
    existingLeaveIds.forEach((id) => {
      if (!archiveLeaveIds.has(id)) {
        leavesToDeleteInReplace += 1;
      }
    });
  }

  return {
    hasSettings: Boolean(restoreSettings && archive.data.systemSettings),
    staffToCreate,
    staffToUpdate,
    staffSkipped,
    staffPrivateValid,
    staffToDeleteInReplace,
    leavesToCreate,
    leavesToUpdate,
    leavesSkipped,
    leavesToDeleteInReplace,
  };
}

function ensureMinLen(val: unknown, minLen: number, maxLen: number, fallback: string): string {
  const cleaned = String(val ?? '').trim().slice(0, maxLen);
  return cleaned.length >= minLen ? cleaned : fallback.slice(0, maxLen);
}

export function sanitizeSystemSettingsForRestore(
  st: Omit<SystemSettings, 'updatedAt'>,
  actorUid: string,
  actorName: string
) {
  const cleanDepts = Array.isArray(st.departments)
    ? st.departments
        .map((d) => String(d ?? '').trim().slice(0, MAX_LENGTHS.department))
        .filter((d) => d.length >= 2)
        .slice(0, 30)
    : [];

  return {
    settingId: 'general',
    officeName: ensureMinLen(st.officeName, 2, MAX_LENGTHS.officeName, DEFAULT_SYSTEM_SETTINGS.officeName),
    provinceName: ensureMinLen(st.provinceName, 2, MAX_LENGTHS.provinceName, DEFAULT_SYSTEM_SETTINGS.provinceName),
    defaultDocumentPrefix: ensureMinLen(
      st.defaultDocumentPrefix,
      1,
      MAX_LENGTHS.documentPrefix,
      DEFAULT_SYSTEM_SETTINGS.defaultDocumentPrefix
    ),
    defaultAddressedTo: ensureMinLen(
      st.defaultAddressedTo,
      2,
      MAX_LENGTHS.addressedTo,
      DEFAULT_SYSTEM_SETTINGS.defaultAddressedTo
    ),
    defaultSupervisorTitle: ensureMinLen(
      st.defaultSupervisorTitle,
      2,
      MAX_LENGTHS.addressedTo,
      DEFAULT_SYSTEM_SETTINGS.defaultSupervisorTitle
    ),
    defaultAnnualVacationQuota: Math.min(30, Math.max(0, Number(st.defaultAnnualVacationQuota) || 10)),
    activeFiscalYear: Math.min(2650, Math.max(2560, Math.round(Number(st.activeFiscalYear) || 2570))),
    departments: cleanDepts.length > 0 ? cleanDepts : [...DEFAULT_SYSTEM_SETTINGS.departments],
    autoNotifyOnSubmit: Boolean(st.autoNotifyOnSubmit),
    updatedByUid: actorUid,
    updatedByName: ensureMinLen(actorName, 1, MAX_LENGTHS.fullName, 'ผู้ดูแลระบบ'),
  };
}

export function sanitizeStaffPublicForRestore(
  s: Omit<StaffPublicProfile, 'createdAt' | 'updatedAt'>
) {
  return {
    uid: s.uid,
    fullName: ensureMinLen(s.fullName, 2, MAX_LENGTHS.fullName, 'บุคลากร'),
    position: ensureMinLen(s.position, 2, MAX_LENGTHS.position, 'เจ้าหน้าที่'),
    department: ensureMinLen(
      s.department,
      2,
      MAX_LENGTHS.department,
      DEFAULT_SYSTEM_SETTINGS.departments[0]
    ),
    employmentType: VALID_EMPLOYMENT_TYPES.includes(s.employmentType) ? s.employmentType : 'ข้าราชการ',
    role: VALID_ROLES.includes(s.role) ? s.role : 'staff',
    accumulatedVacationDays: Math.min(60, Math.max(0, Number(s.accumulatedVacationDays) || 0)),
    annualVacationQuota: Math.min(30, Math.max(0, Number(s.annualVacationQuota) || 10)),
    usedVacationDays: Math.min(90, Math.max(0, Number(s.usedVacationDays) || 0)),
    usedSickDays: Math.min(365, Math.max(0, Number(s.usedSickDays) || 0)),
    usedPersonalDays: Math.min(90, Math.max(0, Number(s.usedPersonalDays) || 0)),
    usedOtherDays: Math.min(365, Math.max(0, Number(s.usedOtherDays) || 0)),
    isActive: Boolean(s.isActive),
  };
}

export function sanitizeStaffPrivateForRestore(p: Omit<StaffPrivatePII, 'updatedAt'>) {
  return {
    uid: p.uid,
    email: String(p.email).trim().slice(0, 160),
    phone: String(p.phone ?? '').slice(0, MAX_LENGTHS.phone),
    contactAddress: String(p.contactAddress ?? '').slice(0, MAX_LENGTHS.contactAddress),
    age: Math.min(90, Math.max(18, Math.round(Number(p.age) || 30))),
    hireDate: String(p.hireDate ?? '').slice(0, 40),
    telegramChatId: String(p.telegramChatId ?? '').slice(0, MAX_LENGTHS.telegramChatId),
    ...(p.lineUserId ? { lineUserId: String(p.lineUserId).slice(0, 64) } : {}),
  };
}

export function sanitizeLeaveRequestForRestore(r: BackupLeaveBundle['request']) {
  const safeLeaveType = VALID_LEAVE_TYPES.includes(r.leaveType) ? r.leaveType : 'other';
  const safeStatus = VALID_LEAVE_STATUSES.includes(r.status) ? r.status : 'pending_verifier';
  const dept = ensureMinLen(
    r.department,
    2,
    MAX_LENGTHS.department,
    DEFAULT_SYSTEM_SETTINGS.departments[0]
  );

  return {
    requestId: r.requestId,
    documentNo: String(r.documentNo ?? '').slice(0, MAX_LENGTHS.documentNo),
    requesterUid: r.requesterUid,
    requesterName: ensureMinLen(r.requesterName, 2, MAX_LENGTHS.fullName, 'บุคลากร'),
    requesterPosition: ensureMinLen(r.requesterPosition, 2, MAX_LENGTHS.position, 'เจ้าหน้าที่'),
    department: dept,
    leaveType: safeLeaveType,
    startDate: r.startDate,
    endDate: r.endDate >= r.startDate ? r.endDate : r.startDate,
    workingDays: Math.min(180, Math.max(0.5, Number(r.workingDays) || 1)),
    fiscalYear: Math.min(2650, Math.max(2560, Math.round(Number(r.fiscalYear) || 2570))),
    priorUsedDays: Math.min(365, Math.max(0, Number(r.priorUsedDays) || 0)),
    accumulatedDaysAtSubmit: Math.min(60, Math.max(0, Number(r.accumulatedDaysAtSubmit) || 0)),
    annualQuotaAtSubmit: Math.min(30, Math.max(0, Number(r.annualQuotaAtSubmit) || 10)),
    substituteUid: String(r.substituteUid ?? '').slice(0, 128),
    substituteName: String(r.substituteName ?? '').slice(0, MAX_LENGTHS.fullName),
    status: safeStatus,
    verifierUid: String(r.verifierUid ?? '').slice(0, 128),
    verifierName: String(r.verifierName ?? '').slice(0, MAX_LENGTHS.fullName),
    verifierPosition: String(r.verifierPosition ?? '').slice(0, MAX_LENGTHS.position),
    verifiedAt: String(r.verifiedAt ?? '').slice(0, 40),
    supervisorUid: String(r.supervisorUid ?? '').slice(0, 128),
    supervisorName: String(r.supervisorName ?? '').slice(0, MAX_LENGTHS.fullName),
    supervisorPosition: String(r.supervisorPosition ?? '').slice(0, MAX_LENGTHS.position),
    supervisorComment: String(r.supervisorComment ?? '').slice(0, MAX_LENGTHS.supervisorComment),
    decisionAt: String(r.decisionAt ?? '').slice(0, 40),
    telegramNotifiedAt: String(r.telegramNotifiedAt ?? '').slice(0, 40),
    ...(r.lineNotifiedAt ? { lineNotifiedAt: String(r.lineNotifiedAt).slice(0, 40) } : {}),
  };
}

export function sanitizeLeavePrivateForRestore(
  p: Omit<LeaveRequestPrivateDetails, 'updatedAt'>,
  fallbackRequesterUid: string,
  fallbackDept: string
) {
  return {
    requesterUid: fallbackRequesterUid,
    writtenAt: ensureMinLen(p.writtenAt, 1, MAX_LENGTHS.writtenAt, fallbackDept || 'สสอ.ดอนพุด'),
    addressedTo: ensureMinLen(
      p.addressedTo,
      1,
      MAX_LENGTHS.addressedTo,
      DEFAULT_SYSTEM_SETTINGS.defaultAddressedTo
    ),
    reason: String(p.reason ?? '').slice(0, MAX_LENGTHS.reason),
    contactAddress: String(p.contactAddress ?? '').slice(0, MAX_LENGTHS.contactAddress),
    contactPhone: String(p.contactPhone ?? '').slice(0, MAX_LENGTHS.phone),
    overseasCountry: String(p.overseasCountry ?? '').slice(0, MAX_LENGTHS.overseasCountry),
    overseasPurpose: String(p.overseasPurpose ?? '').slice(0, MAX_LENGTHS.overseasPurpose),
    holidayDays: Math.min(180, Math.max(0, Number(p.holidayDays) || 0)),
    holidayRange: String(p.holidayRange ?? '').slice(0, 100),
    personalDays: Math.min(180, Math.max(0, Number(p.personalDays) || 0)),
    personalRange: String(p.personalRange ?? '').slice(0, 100),
    vacationDays: Math.min(180, Math.max(0, Number(p.vacationDays) || 0)),
    vacationRange: String(p.vacationRange ?? '').slice(0, 100),
    otherDays: Math.min(180, Math.max(0, Number(p.otherDays) || 0)),
    otherLabel: String(p.otherLabel ?? '').slice(0, 120),
    otherRange: String(p.otherRange ?? '').slice(0, 100),
  };
}

function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  // Protect Excel against formula injection (=, +, -, @)
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  const escaped = safe.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function generateStaffCsv(staffList: StaffPublicProfile[]): string {
  const headers = [
    'UID',
    'ชื่อ-นามสกุล',
    'ตำแหน่ง',
    'หน่วยงานสังกัด',
    'ประเภทบุคลากร',
    'บทบาทในระบบ',
    'วันลาพักผ่อนสะสม',
    'สิทธิลาพักผ่อนประจำปี',
    'ใช้ลาพักผ่อนแล้ว',
    'คงเหลือลาพักผ่อน',
    'ใช้ลาป่วยแล้ว',
    'ใช้ลากิจแล้ว',
    'ใช้ลาอื่นๆแล้ว',
    'สถานะใช้งาน',
  ];
  const rows = staffList.map((s) => {
    const remaining = Math.max(0, s.accumulatedVacationDays + s.annualVacationQuota - s.usedVacationDays);
    return [
      s.uid,
      s.fullName,
      s.position,
      s.department,
      s.employmentType,
      s.role,
      s.accumulatedVacationDays,
      s.annualVacationQuota,
      s.usedVacationDays,
      remaining,
      s.usedSickDays,
      s.usedPersonalDays,
      s.usedOtherDays,
      s.isActive ? 'ใช้งาน' : 'ระงับ',
    ]
      .map(escapeCsvCell)
      .join(',');
  });
  return `\uFEFF${[headers.map(escapeCsvCell).join(','), ...rows].join('\r\n')}`;
}

export function generateLeaveRequestsCsv(requests: LeaveRequest[]): string {
  const headers = [
    'รหัสคำขอ',
    'เลขที่หนังสือ',
    'ชื่อผู้ขอลา',
    'ตำแหน่ง',
    'หน่วยงาน',
    'ประเภทการลา',
    'วันที่เริ่มลา',
    'วันที่สิ้นสุด',
    'จำนวนวันทำการ',
    'ปีงบประมาณ',
    'สถานะ',
    'ผู้ปฏิบัติงานแทน',
    'ผู้ตรวจสอบสถิติ',
    'ผู้อนุมัติ',
    'ความเห็นผู้อนุมัติ',
  ];
  const rows = requests.map((r) =>
    [
      r.requestId,
      r.documentNo ?? '',
      r.requesterName,
      r.requesterPosition,
      r.department,
      LEAVE_TYPE_LABELS[r.leaveType] ?? r.leaveType,
      r.startDate,
      r.endDate,
      r.workingDays,
      r.fiscalYear,
      LEAVE_STATUS_LABELS[r.status] ?? r.status,
      r.substituteName ?? '',
      r.verifierName ?? '',
      r.supervisorName ?? '',
      r.supervisorComment ?? '',
    ]
      .map(escapeCsvCell)
      .join(',')
  );
  return `\uFEFF${[headers.map(escapeCsvCell).join(','), ...rows].join('\r\n')}`;
}

export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
