import React, { useEffect, useMemo, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { Printer, X } from 'lucide-react';
import { db } from '../lib/firebase';
import {
  formatThaiDateFullThai,
  getThaiDatePartsThai,
  toLocalIsoDate,
  toThaiNumerals,
} from '../lib/thaiDate';
import { LEAVE_TYPE_LABELS } from '../types/leave';
import type {
  LeaveRequest,
  LeaveRequestPrivateDetails,
  LeaveType,
  StaffPrivatePII,
  StaffPublicProfile,
} from '../types/leave';

export type PrintTemplateType = 'leave_form' | 'record_card' | 'overseas_memo';

interface OfficialPrintModalProps {
  open: boolean;
  initialTemplate: PrintTemplateType;
  leaveRequest: LeaveRequest | null;
  staffProfile: StaffPublicProfile | null;
  fiscalYear: number;
  staffRecords: LeaveRequest[];
  allRequesterRecords?: LeaveRequest[];
  officeName?: string;
  onClose: () => void;
}

const ThaiGarudaSvg: React.FC = () => (
  <svg
    viewBox="0 0 120 120"
    className="w-16 h-16 text-black"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    aria-label="ตราครุฑ"
  >
    {/* Stylized clean official Thai Garuda crest outline */}
    <path d="M60 12 C54 12 50 18 52 24 C47 22 42 26 45 32 C34 25 18 28 10 38 C16 42 25 43 32 42 C20 48 14 55 12 63 C21 63 31 59 38 54 C30 62 27 70 28 77 C35 73 42 66 46 60 L48 86 L40 105 L52 98 L60 108 L68 98 L80 105 L72 86 L74 60 C78 66 85 73 92 77 C93 70 90 62 82 54 C89 59 99 63 108 63 C106 55 100 48 88 42 C95 43 104 42 110 38 C102 28 86 25 75 32 C78 26 73 22 68 24 C70 18 66 12 60 12 Z" />
    <circle cx="60" cy="48" r="7" />
    <path d="M55 24 L60 17 L65 24" />
  </svg>
);

function expandHealthStationName(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('รพ.สต.')) {
    return `โรงพยาบาลส่งเสริมสุขภาพตำบล${trimmed.slice('รพ.สต.'.length).trim()}`;
  }
  return trimmed;
}

function getOfficialSubjectText(leaveType?: LeaveType): string {
  switch (leaveType) {
    case 'sick':
      return 'ขอลาป่วย';
    case 'personal':
      return 'ขอลากิจ';
    case 'maternity':
      return 'ขอลาคลอดบุตร';
    case 'ordination':
      return 'ขอลาอุปสมบท';
    case 'other':
      return 'ขอลาอื่นๆ';
    case 'overseas':
      return 'ขออนุญาตไปต่างประเทศ';
    default:
      return 'ขอลาพักผ่อน';
  }
}

const CircleRadio: React.FC<{ checked: boolean }> = ({ checked }) => (
  <span
    aria-hidden="true"
    className="inline-flex items-center justify-center w-[17px] h-[17px] rounded-full border-[1.2px] border-black text-[12px] leading-none shrink-0"
  >
    {checked ? '✓' : ''}
  </span>
);

export const OfficialPrintModal: React.FC<OfficialPrintModalProps> = ({
  open,
  initialTemplate,
  leaveRequest,
  staffProfile,
  fiscalYear,
  staffRecords,
  allRequesterRecords,
  officeName,
  onClose,
}) => {
  const [template, setTemplate] = useState<PrintTemplateType>(initialTemplate);
  const [privateDetail, setPrivateDetail] = useState<LeaveRequestPrivateDetails | null>(null);
  const [staffPrivate, setStaffPrivate] = useState<StaffPrivatePII | null>(null);

  useEffect(() => {
    setTemplate(initialTemplate);
  }, [initialTemplate]);

  useEffect(() => {
    if (!open) return;
    let active = true;

    const loadDetails = async () => {
      if (leaveRequest) {
        try {
          const snap = await getDoc(
            doc(db, 'leave_requests', leaveRequest.requestId, 'private', 'details')
          );
          if (active) {
            setPrivateDetail(snap.exists() ? (snap.data() as LeaveRequestPrivateDetails) : null);
          }
        } catch {
          if (active) setPrivateDetail(null);
        }
      }
      const targetUid = staffProfile?.uid ?? leaveRequest?.requesterUid;
      if (targetUid) {
        try {
          const snap = await getDoc(doc(db, 'staff_private', targetUid));
          if (active) {
            setStaffPrivate(snap.exists() ? (snap.data() as StaffPrivatePII) : null);
          }
        } catch {
          if (active) setStaffPrivate(null);
        }
      }
    };
    void loadDetails();
    return () => {
      active = false;
    };
  }, [open, leaveRequest?.requestId, staffProfile?.uid]);

  // Find most recent prior leave for "ครั้งสุดท้ายตั้งแต่ ... ถึงวันที่ ... มีกำหนด ... วัน"
  const lastPriorLeave = useMemo(() => {
    if (!leaveRequest) return null;
    const pool = allRequesterRecords?.length ? allRequesterRecords : staffRecords;
    const currentCreatedMs = leaveRequest.createdAt?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
    const candidates = pool.filter((r) => {
      if (r.requestId === leaveRequest.requestId) return false;
      if (r.status === 'cancelled' || r.status === 'rejected') return false;
      if (!['sick', 'personal', 'maternity'].includes(r.leaveType)) return false;
      if (r.startDate < leaveRequest.startDate) return true;
      if (r.startDate === leaveRequest.startDate) {
        const rCreatedMs = r.createdAt?.toMillis?.() ?? 0;
        return rCreatedMs < currentCreatedMs;
      }
      return false;
    });
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => {
      const endCmp = b.endDate.localeCompare(a.endDate);
      if (endCmp !== 0) return endCmp;
      return b.startDate.localeCompare(a.startDate);
    });
    return candidates[0];
  }, [leaveRequest, allRequesterRecords, staffRecords]);

  if (!open) return null;

  const todayIso = toLocalIsoDate(new Date());
  const writtenIso = leaveRequest?.createdAt
    ? toLocalIsoDate(leaveRequest.createdAt.toDate())
    : todayIso;
  const writtenDatePartsThai = getThaiDatePartsThai(writtenIso);

  const accDays =
    leaveRequest?.accumulatedDaysAtSubmit ?? staffProfile?.accumulatedVacationDays ?? 10;
  const quotaDays =
    leaveRequest?.annualQuotaAtSubmit ?? staffProfile?.annualVacationQuota ?? 10;
  const totalEntitlement = accDays + quotaDays;
  const priorUsed = leaveRequest?.priorUsedDays ?? 0;
  const currentDays = leaveRequest?.workingDays ?? 0;
  const sumUsed = priorUsed + currentDays;

  const resolvedOfficeName = officeName?.trim() || 'สำนักงานสาธารณสุขอำเภอดอนพุด';
  const rawWrittenAt =
    privateDetail?.writtenAt || leaveRequest?.department || resolvedOfficeName;
  const formattedWrittenAt = toThaiNumerals(expandHealthStationName(rawWrittenAt));
  const addressedToText = toThaiNumerals(
    privateDetail?.addressedTo || 'สาธารณสุขอำเภอดอนพุด'
  );
  const requesterName = leaveRequest?.requesterName ?? staffProfile?.fullName ?? '';
  const requesterPosition = toThaiNumerals(
    leaveRequest?.requesterPosition ?? staffProfile?.position ?? ''
  );
  const affiliationText = toThaiNumerals(
    `${resolvedOfficeName} สำนักงานปลัดกระทรวงสาธารณสุข`
  );
  const reasonText = toThaiNumerals(privateDetail?.reason || '');
  const contactAddressThai = toThaiNumerals(
    privateDetail?.contactAddress || staffPrivate?.contactAddress || '-'
  );
  const contactPhoneThai = toThaiNumerals(
    privateDetail?.contactPhone || staffPrivate?.phone || '-'
  );

  const isVacationForm = !leaveRequest || leaveRequest.leaveType === 'vacation';
  const activeLeaveType = leaveRequest?.leaveType ?? 'vacation';

  const supervisorOpinionText = (() => {
    if (leaveRequest?.supervisorComment?.trim()) {
      return toThaiNumerals(leaveRequest.supervisorComment.trim());
    }
    if (leaveRequest?.status === 'approved') return 'อนุญาต';
    if (leaveRequest?.status === 'rejected') return 'ไม่อนุญาต';
    return '';
  })();

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs overflow-y-auto p-2 sm:p-6 print-only-container">
      {/* Control Toolbar (Hidden on Print) */}
      <div className="no-print max-w-4xl mx-auto mb-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setTemplate('leave_form')}
            className={`min-h-[40px] px-3 py-1.5 text-xs font-medium rounded-xl cursor-pointer ${
              template === 'leave_form'
                ? 'bg-teal-700 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            {isVacationForm ? 'แบบใบลาพักผ่อน' : 'แบบใบลาป่วย ลาคลอดบุตร ลากิจส่วนตัว'}
          </button>
          <button
            type="button"
            onClick={() => setTemplate('record_card')}
            className={`min-h-[40px] px-3 py-1.5 text-xs font-medium rounded-xl cursor-pointer ${
              template === 'record_card'
                ? 'bg-teal-700 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            บัตรบันทึกการลา
          </button>
          <button
            type="button"
            onClick={() => setTemplate('overseas_memo')}
            className={`min-h-[40px] px-3 py-1.5 text-xs font-medium rounded-xl cursor-pointer ${
              template === 'overseas_memo'
                ? 'bg-teal-700 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            บันทึกข้อความไปต่างประเทศ
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-[44px] px-4 py-2 bg-slate-900 dark:bg-teal-600 hover:bg-slate-800 dark:hover:bg-teal-500 text-white text-sm font-medium rounded-xl inline-flex items-center gap-2 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>พิมพ์ / บันทึกเป็น PDF</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่างพิมพ์"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center border border-slate-200 dark:border-slate-700 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* A4 Official Sheet (TH SarabunIT๙ + Thai Numerals) */}
      <div className="print-sheet max-w-[210mm] min-h-[297mm] mx-auto bg-white text-black font-official p-[14mm] sm:p-[18mm] shadow-lg text-[19px] leading-[1.38]">
        {/* TEMPLATE 1A: แบบใบลาป่วย ลาคลอดบุตร ลากิจส่วนตัว (ตรงตามเอกสารแนบ) */}
        {template === 'leave_form' && !isVacationForm && (
          <div>
            <h1 className="text-center text-[22px] font-bold mb-3">
              แบบใบลาป่วย ลาคลอดบุตร ลากิจส่วนตัว
            </h1>

            {/* Header: เขียนที่ / วันที่ (ขวา) */}
            <div className="flex justify-end mt-2">
              <div className="w-[46%] space-y-0.5">
                <p>เขียนที่{formattedWrittenAt}</p>
                <p className="-ml-10">
                  วันที่&nbsp;&nbsp;{writtenDatePartsThai.day}&nbsp;&nbsp;{writtenDatePartsThai.month}&nbsp;&nbsp;{writtenDatePartsThai.year}
                </p>
              </div>
            </div>

            {/* Subject & Addressee */}
            <div className="mt-2 space-y-0.5">
              <p>เรื่อง&nbsp;&nbsp;{getOfficialSubjectText(activeLeaveType)}</p>
              <p>เรียน&nbsp;&nbsp;{addressedToText}</p>
            </div>

            {/* Identity & Affiliation */}
            <p className="mt-3 indent-16">
              ข้าพเจ้า&nbsp;&nbsp;{requesterName}&nbsp;&nbsp;ตำแหน่ง&nbsp;&nbsp;{requesterPosition}&nbsp;&nbsp;สังกัด&nbsp;&nbsp;{affiliationText}
            </p>

            {/* Circular Leave Type Selection */}
            <div className="mt-1.5 flex items-center gap-8 pl-2">
              <span className="shrink-0">ขอลา</span>
              <div className="space-y-1 flex-1">
                <div className="flex items-baseline gap-5">
                  <span className="inline-flex items-center gap-4 min-w-[110px]">
                    <CircleRadio checked={activeLeaveType === 'sick'} />
                    <span>ป่วย</span>
                  </span>
                  {activeLeaveType === 'sick' && reasonText && (
                    <span>เนื่องจาก {reasonText}</span>
                  )}
                </div>

                <div className="flex items-baseline gap-5">
                  <span className="inline-flex items-center gap-4 min-w-[110px]">
                    <CircleRadio checked={activeLeaveType === 'personal'} />
                    <span>กิจส่วนตัว</span>
                  </span>
                  {activeLeaveType === 'personal' && reasonText && (
                    <span>เนื่องจาก {reasonText}</span>
                  )}
                </div>

                <div className="flex items-baseline gap-5">
                  <span className="inline-flex items-center gap-4 min-w-[110px]">
                    <CircleRadio checked={activeLeaveType === 'maternity'} />
                    <span>คลอดบุตร</span>
                  </span>
                  {activeLeaveType === 'maternity' && reasonText && (
                    <span>เนื่องจาก {reasonText}</span>
                  )}
                </div>

                {(activeLeaveType === 'ordination' || activeLeaveType === 'other') && (
                  <div className="flex items-baseline gap-5">
                    <span className="inline-flex items-center gap-4 min-w-[110px]">
                      <CircleRadio checked />
                      <span>{LEAVE_TYPE_LABELS[activeLeaveType]}</span>
                    </span>
                    {reasonText && <span>เนื่องจาก {reasonText}</span>}
                  </div>
                )}
              </div>
            </div>

            {/* Date Range, Last Leave & Contact */}
            <p className="mt-2.5">
              ตั้งแต่วันที่&nbsp;&nbsp;{formatThaiDateFullThai(leaveRequest.startDate)}&nbsp;&nbsp;ถึงวันที่&nbsp;&nbsp;{formatThaiDateFullThai(leaveRequest.endDate)}&nbsp;&nbsp;มีกำหนด&nbsp;&nbsp;{toThaiNumerals(currentDays)}&nbsp;&nbsp;วัน&nbsp;&nbsp;ข้าพเจ้าได้ลา{' '}
              (&nbsp;{lastPriorLeave?.leaveType === 'sick' ? '/' : '\u00A0'}&nbsp;) ป่วย{' '}
              (&nbsp;{lastPriorLeave?.leaveType === 'personal' ? '/' : '\u00A0'}&nbsp;) กิจส่วนตัว{' '}
              (&nbsp;{lastPriorLeave?.leaveType === 'maternity' ? '/' : '\u00A0'}&nbsp;) คลอดบุตร{' '}
              ครั้งสุดท้ายตั้งแต่&nbsp;&nbsp;
              {lastPriorLeave ? formatThaiDateFullThai(lastPriorLeave.startDate) : '......................'}
              &nbsp;&nbsp;ถึงวันที่&nbsp;&nbsp;
              {lastPriorLeave ? formatThaiDateFullThai(lastPriorLeave.endDate) : '......................'}
              &nbsp;&nbsp;มีกำหนด&nbsp;&nbsp;
              {lastPriorLeave ? toThaiNumerals(lastPriorLeave.workingDays) : '......'}
              &nbsp;&nbsp;วัน&nbsp;&nbsp;ในระหว่างลาติดต่อข้าพเจ้าได้ที่&nbsp;&nbsp;{contactAddressThai}&nbsp;&nbsp;โทรศัพท์&nbsp;&nbsp;{contactPhoneThai}
            </p>

            {/* Closing & Requester Signature */}
            <div className="flex justify-end mt-4">
              <div className="w-[44%] text-center space-y-5">
                <p>ขอแสดงความนับถือ</p>
                <div className="pt-1 space-y-0.5">
                  <p>(ลงชื่อ)</p>
                  <p>({requesterName})</p>
                </div>
              </div>
            </div>

            {/* Statistics Table (Left Half) */}
            <div className="mt-3 w-[50%]">
              <p className="mb-0.5">สถิติการลาในปีงบประมาณนี้</p>
              <table className="w-full border-collapse border border-black text-center text-[18px]">
                <thead>
                  <tr>
                    <th className="border border-black py-0.5 px-2 font-normal w-1/3">ลามาแล้ว</th>
                    <th className="border border-black py-0.5 px-2 font-normal w-1/3">ลาครั้งนี้</th>
                    <th className="border border-black py-0.5 px-2 font-normal w-1/3">รวมเป็น</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="h-8">
                    <td className="border border-black">{toThaiNumerals(priorUsed)}</td>
                    <td className="border border-black">{toThaiNumerals(currentDays)}</td>
                    <td className="border border-black">{toThaiNumerals(sumUsed)}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Bottom Two Columns: Verifier & Delegation (Left) | Supervisor Opinion (Right) */}
            <div className="grid grid-cols-2 gap-10 mt-5 items-start">
              {/* Left Column */}
              <div>
                <div className="space-y-0.5">
                  <p>ลงชื่อ.......................................ผู้ตรวจสอบ</p>
                  <p className="pl-10">
                    ({leaveRequest.verifierName || '.......................................'})
                  </p>
                  <p>
                    ตำแหน่ง{' '}
                    {leaveRequest.verifierPosition
                      ? toThaiNumerals(leaveRequest.verifierPosition)
                      : '.......................................'}
                  </p>
                  <p className="pl-6">
                    วันที่{' '}
                    {leaveRequest.verifiedAt
                      ? formatThaiDateFullThai(leaveRequest.verifiedAt)
                      : '.......................................'}
                  </p>
                </div>

                <div className="mt-3 space-y-0.5">
                  <p>ในการลาครั้งนี้ข้าพเจ้าขอมอบการงานในหน้าที่</p>
                  <p>
                    ให้กับ&nbsp;&nbsp;{leaveRequest.substituteName || '................................................'}
                  </p>
                </div>

                <div className="mt-9 space-y-0.5">
                  <p>(ลงชื่อ).......................................ผู้รับมอบ</p>
                  <p>(ลงชื่อ).......................................ผู้มอบ</p>
                </div>
              </div>

              {/* Right Column */}
              <div>
                <p>ความเห็นของผู้บังคับบัญชา</p>
                <div className="min-h-[48px] py-1">
                  {supervisorOpinionText && <p>{supervisorOpinionText}</p>}
                </div>

                <div className="space-y-0.5">
                  <p>ลงชื่อ.......................................</p>
                  <p className="pl-10">
                    ({leaveRequest.supervisorName || '.......................................'})
                  </p>
                  <p>
                    ตำแหน่ง{' '}
                    {leaveRequest.supervisorPosition
                      ? toThaiNumerals(leaveRequest.supervisorPosition)
                      : '.......................................'}
                  </p>
                  <p>
                    วันที่{' '}
                    {leaveRequest.decisionAt
                      ? formatThaiDateFullThai(leaveRequest.decisionAt)
                      : '.......................................'}
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TEMPLATE 1B: แบบใบลาพักผ่อน (TH SarabunIT๙ + เลขไทย) */}
        {template === 'leave_form' && isVacationForm && (
          <div className="space-y-3">
            <h1 className="text-center text-[22px] font-bold mb-2">แบบใบลาพักผ่อน</h1>

            <div className="flex justify-end">
              <div className="w-[46%] space-y-0.5">
                <p>เขียนที่{formattedWrittenAt}</p>
                <p className="-ml-10">
                  วันที่&nbsp;&nbsp;{writtenDatePartsThai.day}&nbsp;&nbsp;{writtenDatePartsThai.month}&nbsp;&nbsp;{writtenDatePartsThai.year}
                </p>
              </div>
            </div>

            <div className="space-y-0.5">
              <p>เรื่อง&nbsp;&nbsp;ขอลาพักผ่อน</p>
              <p>เรียน&nbsp;&nbsp;{addressedToText}</p>
            </div>

            <div className="space-y-1">
              <p className="indent-16">
                ข้าพเจ้า&nbsp;&nbsp;{requesterName}&nbsp;&nbsp;ตำแหน่ง&nbsp;&nbsp;{requesterPosition}&nbsp;&nbsp;สังกัด&nbsp;&nbsp;{affiliationText}
              </p>
              <p>
                มีวันลาพักผ่อนสะสม&nbsp;&nbsp;{toThaiNumerals(accDays)}&nbsp;&nbsp;วันทำการ
                &nbsp;&nbsp;มีสิทธิลาพักผ่อนประจำปีนี้อีก&nbsp;&nbsp;{toThaiNumerals(quotaDays)}&nbsp;&nbsp;วันทำการ
                &nbsp;&nbsp;รวมเป็น&nbsp;&nbsp;{toThaiNumerals(totalEntitlement)}&nbsp;&nbsp;วันทำการ
              </p>
              <p>
                ขอลาพักผ่อนตั้งแต่วันที่&nbsp;&nbsp;
                {leaveRequest ? formatThaiDateFullThai(leaveRequest.startDate) : '..............................'}
                &nbsp;&nbsp;ถึงวันที่&nbsp;&nbsp;
                {leaveRequest ? formatThaiDateFullThai(leaveRequest.endDate) : '..............................'}
                &nbsp;&nbsp;มีกำหนด&nbsp;&nbsp;{toThaiNumerals(currentDays)}&nbsp;&nbsp;วัน
                {reasonText ? `  เนื่องจาก ${reasonText}` : ''}
              </p>
              <p>
                ในระหว่างลาจะติดต่อข้าพเจ้าได้ที่&nbsp;&nbsp;{contactAddressThai}&nbsp;&nbsp;โทรศัพท์&nbsp;&nbsp;{contactPhoneThai}
              </p>
            </div>

            <div className="flex justify-end pt-2">
              <div className="w-[44%] text-center space-y-5">
                <p>ขอแสดงความนับถือ</p>
                <div className="pt-1 space-y-0.5">
                  <p>(ลงชื่อ)</p>
                  <p>({requesterName})</p>
                </div>
              </div>
            </div>

            <div className="mt-2 w-[50%]">
              <p className="mb-0.5">สถิติการลาในปีงบประมาณนี้</p>
              <table className="w-full border-collapse border border-black text-center text-[18px]">
                <thead>
                  <tr>
                    <th className="border border-black py-0.5 px-2 font-normal w-1/3">ลามาแล้ว</th>
                    <th className="border border-black py-0.5 px-2 font-normal w-1/3">ลาครั้งนี้</th>
                    <th className="border border-black py-0.5 px-2 font-normal w-1/3">รวมเป็น</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="h-8">
                    <td className="border border-black">{toThaiNumerals(priorUsed)}</td>
                    <td className="border border-black">{toThaiNumerals(currentDays)}</td>
                    <td className="border border-black">{toThaiNumerals(sumUsed)}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-2 gap-10 pt-3 items-start">
              <div>
                <div className="space-y-0.5">
                  <p>ลงชื่อ.......................................ผู้ตรวจสอบ</p>
                  <p className="pl-10">
                    ({leaveRequest?.verifierName || '.......................................'})
                  </p>
                  <p>
                    ตำแหน่ง{' '}
                    {leaveRequest?.verifierPosition
                      ? toThaiNumerals(leaveRequest.verifierPosition)
                      : '.......................................'}
                  </p>
                  <p className="pl-6">
                    วันที่{' '}
                    {leaveRequest?.verifiedAt
                      ? formatThaiDateFullThai(leaveRequest.verifiedAt)
                      : '.......................................'}
                  </p>
                </div>

                <div className="mt-4 space-y-0.5">
                  <p>ในการลาครั้งนี้ข้าพเจ้าขอมอบการงานในหน้าที่</p>
                  <p>
                    ให้กับ&nbsp;&nbsp;{leaveRequest?.substituteName || '................................................'}
                  </p>
                </div>

                <div className="mt-8 space-y-0.5">
                  <p>(ลงชื่อ).......................................ผู้รับมอบ</p>
                  <p>(ลงชื่อ).......................................ผู้มอบ</p>
                </div>
              </div>

              <div className="space-y-4">
                <div>
                  <p>ความเห็นของผู้บังคับบัญชา</p>
                  <div className="min-h-[38px] py-0.5">
                    {leaveRequest?.supervisorComment ? (
                      <p>{toThaiNumerals(leaveRequest.supervisorComment)}</p>
                    ) : (
                      <p className="border-b border-dotted border-black pt-5" />
                    )}
                  </div>
                </div>

                <div>
                  <p className="font-bold">คำสั่ง</p>
                  <p className="pl-4 space-x-6 mt-0.5">
                    <span>(&nbsp;{leaveRequest?.status === 'approved' ? '✓' : '\u00A0'}&nbsp;) อนุญาต</span>
                    <span>(&nbsp;{leaveRequest?.status === 'rejected' ? '✓' : '\u00A0'}&nbsp;) ไม่อนุญาต</span>
                  </p>
                </div>

                <div className="space-y-0.5 pt-2">
                  <p>ลงชื่อ.......................................</p>
                  <p className="pl-10">
                    ({leaveRequest?.supervisorName || '.......................................'})
                  </p>
                  <p>
                    ตำแหน่ง{' '}
                    {leaveRequest?.supervisorPosition
                      ? toThaiNumerals(leaveRequest.supervisorPosition)
                      : '.......................................'}
                  </p>
                  <p>
                    วันที่{' '}
                    {leaveRequest?.decisionAt
                      ? formatThaiDateFullThai(leaveRequest.decisionAt)
                      : '.......................................'}
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TEMPLATE 2: บัตรบันทึกการลา (TH SarabunIT๙ + เลขไทย) */}
        {template === 'record_card' && (
          <div className="space-y-3">
            <h1 className="text-center text-[21px] font-bold">
              บัตรบันทึกการลาของข้าราชการ ลูกจ้าง และเจ้าหน้าที่
            </h1>
            <p className="text-center font-semibold">
              หน่วยงาน{' '}
              <span className="border-b border-dotted border-black px-4 inline-block min-w-[260px]">
                {toThaiNumerals(
                  staffProfile?.department ?? leaveRequest?.department ?? resolvedOfficeName
                )}
              </span>
            </p>

            <div className="space-y-1 text-[18px] pt-1">
              <p>
                ชื่อ{' '}
                <span className="border-b border-dotted border-black px-2 inline-block min-w-[220px]">
                  {requesterName}
                </span>{' '}
                อายุ{' '}
                <span className="border-b border-dotted border-black px-2 inline-block min-w-[45px] text-center">
                  {staffPrivate?.age !== undefined ? toThaiNumerals(staffPrivate.age) : ''}
                </span>{' '}
                ปี บรรจุเมื่อ{' '}
                <span className="border-b border-dotted border-black px-2 inline-block min-w-[160px]">
                  {staffPrivate?.hireDate ? toThaiNumerals(staffPrivate.hireDate) : ''}
                </span>
              </p>
              <p>
                ตำแหน่ง{' '}
                <span className="border-b border-dotted border-black px-2 inline-block min-w-[210px]">
                  {requesterPosition}
                </span>{' '}
                ขณะนี้ปฏิบัติงานที่{' '}
                <span className="border-b border-dotted border-black px-2 inline-block min-w-[200px]">
                  {toThaiNumerals(staffProfile?.department ?? leaveRequest?.department ?? '')}
                </span>
              </p>
            </div>

            <table className="w-full border-collapse border border-black text-[16px] mt-2">
              <thead>
                <tr>
                  <th rowSpan={2} className="border border-black py-1 px-1.5 text-center w-12">
                    ลำดับ<br />ที่
                  </th>
                  <th rowSpan={2} className="border border-black py-1 px-2 text-center w-36">
                    วัน เดือน ปี
                  </th>
                  <th colSpan={6} className="border border-black py-1 px-2 text-center">
                    รายการลา
                  </th>
                  <th rowSpan={2} className="border border-black py-1 px-2 text-center w-32">
                    ผู้อนุมัติ
                  </th>
                  <th rowSpan={2} className="border border-black py-1 px-2 text-center">
                    หมายเหตุ
                  </th>
                </tr>
                <tr>
                  <th className="border border-black py-1 px-1.5 text-center">ลากิจ</th>
                  <th className="border border-black py-1 px-1.5 text-center">ลาป่วย</th>
                  <th className="border border-black py-1 px-1.5 text-center">ลาพักผ่อน</th>
                  <th className="border border-black py-1 px-1.5 text-center">ลาคลอด</th>
                  <th className="border border-black py-1 px-1.5 text-center">ลาบวช</th>
                  <th className="border border-black py-1 px-1.5 text-center">อื่นๆ</th>
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: Math.max(16, staffRecords.length) }).map((_, idx) => {
                  const rec = staffRecords[idx];
                  return (
                    <tr key={idx} className="h-7">
                      <td className="border border-black px-1.5 text-center">
                        {rec ? toThaiNumerals(idx + 1) : ''}
                      </td>
                      <td className="border border-black px-1.5">
                        {rec ? formatThaiDateFullThai(rec.startDate) : ''}
                      </td>
                      <td className="border border-black px-1 text-center">
                        {rec?.leaveType === 'personal' ? toThaiNumerals(rec.workingDays) : ''}
                      </td>
                      <td className="border border-black px-1 text-center">
                        {rec?.leaveType === 'sick' ? toThaiNumerals(rec.workingDays) : ''}
                      </td>
                      <td className="border border-black px-1 text-center">
                        {rec && (rec.leaveType === 'vacation' || rec.leaveType === 'overseas')
                          ? toThaiNumerals(rec.workingDays)
                          : ''}
                      </td>
                      <td className="border border-black px-1 text-center">
                        {rec?.leaveType === 'maternity' ? toThaiNumerals(rec.workingDays) : ''}
                      </td>
                      <td className="border border-black px-1 text-center">
                        {rec?.leaveType === 'ordination' ? toThaiNumerals(rec.workingDays) : ''}
                      </td>
                      <td className="border border-black px-1 text-center">
                        {rec?.leaveType === 'other' ? toThaiNumerals(rec.workingDays) : ''}
                      </td>
                      <td className="border border-black px-1.5">
                        {rec?.supervisorName ?? ''}
                      </td>
                      <td className="border border-black px-1.5">
                        {rec
                          ? rec.status === 'approved'
                            ? `ปีงบ ${toThaiNumerals(fiscalYear)}`
                            : 'รอดำเนินการ'
                          : ''}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* TEMPLATE 3: บันทึกข้อความขออนุญาตไปต่างประเทศ (TH SarabunIT๙ + เลขไทย) */}
        {template === 'overseas_memo' && (
          <div className="space-y-3 text-[18.5px]">
            <div className="flex items-end gap-6">
              <ThaiGarudaSvg />
              <h1 className="text-[26px] font-bold flex-1 text-center pr-16">บันทึกข้อความ</h1>
            </div>

            <div className="space-y-1 border-b border-black pb-2">
              <p>
                <span className="font-bold">ส่วนราชการ</span>{' '}
                <span className="border-b border-dotted border-black px-2 inline-block min-w-[460px]">
                  {toThaiNumerals(
                    leaveRequest?.department ?? `${resolvedOfficeName} จังหวัดสระบุรี`
                  )}
                </span>
              </p>
              <div className="grid grid-cols-2 gap-4">
                <p>
                  <span className="font-bold">ที่</span>{' '}
                  <span className="border-b border-dotted border-black px-2 inline-block min-w-[200px]">
                    {toThaiNumerals(leaveRequest?.documentNo || 'สบ ๐๔๓๒/')}
                  </span>
                </p>
                <p>
                  <span className="font-bold">วันที่</span>{' '}
                  <span className="border-b border-dotted border-black px-2 inline-block min-w-[200px]">
                    {formatThaiDateFullThai(writtenIso)}
                  </span>
                </p>
              </div>
              <p>
                <span className="font-bold">เรื่อง</span> ขออนุญาตไปต่างประเทศ
              </p>
            </div>

            <p>
              <span className="font-bold">เรียน</span>{' '}
              {toThaiNumerals(privateDetail?.addressedTo || 'ผู้ว่าราชการจังหวัดสระบุรี')}
            </p>

            <div className="space-y-1">
              <p className="indent-12">
                ด้วยข้าพเจ้า{' '}
                <span className="border-b border-dotted border-black px-2 inline-block min-w-[180px]">
                  {requesterName}
                </span>{' '}
                ตำแหน่ง{' '}
                <span className="border-b border-dotted border-black px-2 inline-block min-w-[180px]">
                  {requesterPosition}
                </span>
              </p>
              <p>
                สังกัด{' '}
                <span className="border-b border-dotted border-black px-2 inline-block min-w-[210px]">
                  {toThaiNumerals(leaveRequest?.department ?? staffProfile?.department ?? '')}
                </span>{' '}
                ประสงค์จะขออนุญาตเดินทางไปต่างประเทศ ณ{' '}
                <span className="border-b border-dotted border-black px-2 inline-block min-w-[120px]">
                  {toThaiNumerals(privateDetail?.overseasCountry || '')}
                </span>
              </p>
              <p>
                เพื่อ{' '}
                <span className="border-b border-dotted border-black px-2 inline-block min-w-[480px]">
                  {toThaiNumerals(privateDetail?.overseasPurpose || privateDetail?.reason || '')}
                </span>
              </p>
              <p>
                ตั้งแต่วันที่{' '}
                <span className="border-b border-dotted border-black px-2 inline-block min-w-[140px]">
                  {leaveRequest ? formatThaiDateFullThai(leaveRequest.startDate) : ''}
                </span>{' '}
                ถึงวันที่{' '}
                <span className="border-b border-dotted border-black px-2 inline-block min-w-[140px]">
                  {leaveRequest ? formatThaiDateFullThai(leaveRequest.endDate) : ''}
                </span>{' '}
                รวมจำนวน{' '}
                <span className="border-b border-dotted border-black px-2 inline-block min-w-[50px] text-center">
                  {leaveRequest ? toThaiNumerals(leaveRequest.workingDays) : ''}
                </span>{' '}
                วัน โดย
              </p>
            </div>

            <div className="pl-12 space-y-1.5 text-[18px]">
              <div className="flex items-start gap-2">
                <span className="inline-block w-4 h-4 border border-black text-center leading-3 text-xs mt-1.5">
                  {(privateDetail?.holidayDays ?? 0) > 0 ? '✓' : ''}
                </span>
                <div>
                  เดินทางในวันหยุดราชการ จำนวน{' '}
                  <span className="border-b border-dotted border-black px-2 inline-block min-w-[40px] text-center">
                    {privateDetail?.holidayDays ? toThaiNumerals(privateDetail.holidayDays) : ''}
                  </span>{' '}
                  วัน ตั้งแต่วันที่{' '}
                  <span className="border-b border-dotted border-black px-2 inline-block min-w-[170px]">
                    {toThaiNumerals(privateDetail?.holidayRange || '')}
                  </span>
                </div>
              </div>

              <div className="flex items-start gap-2">
                <span className="inline-block w-4 h-4 border border-black text-center leading-3 text-xs mt-1.5">
                  {(privateDetail?.personalDays ?? 0) > 0 ? '✓' : ''}
                </span>
                <div>
                  ได้รับอนุญาตให้ลากิจส่วนตัว จำนวน{' '}
                  <span className="border-b border-dotted border-black px-2 inline-block min-w-[40px] text-center">
                    {privateDetail?.personalDays ? toThaiNumerals(privateDetail.personalDays) : ''}
                  </span>{' '}
                  วัน ตั้งแต่วันที่{' '}
                  <span className="border-b border-dotted border-black px-2 inline-block min-w-[170px]">
                    {toThaiNumerals(privateDetail?.personalRange || '')}
                  </span>
                </div>
              </div>

              <div className="flex items-start gap-2">
                <span className="inline-block w-4 h-4 border border-black text-center leading-3 text-xs mt-1.5">
                  {(privateDetail?.vacationDays ?? 0) > 0 ? '✓' : ''}
                </span>
                <div>
                  ได้รับอนุญาตให้ลาพักผ่อน จำนวน{' '}
                  <span className="border-b border-dotted border-black px-2 inline-block min-w-[40px] text-center">
                    {privateDetail?.vacationDays ? toThaiNumerals(privateDetail.vacationDays) : ''}
                  </span>{' '}
                  วัน ตั้งแต่วันที่{' '}
                  <span className="border-b border-dotted border-black px-2 inline-block min-w-[170px]">
                    {toThaiNumerals(privateDetail?.vacationRange || '')}
                  </span>
                </div>
              </div>

              <div className="flex items-start gap-2">
                <span className="inline-block w-4 h-4 border border-black text-center leading-3 text-xs mt-1.5">
                  {(privateDetail?.otherDays ?? 0) > 0 ? '✓' : ''}
                </span>
                <div>
                  อื่นๆ (ระบุ){' '}
                  <span className="border-b border-dotted border-black px-2 inline-block min-w-[160px]">
                    {toThaiNumerals(privateDetail?.otherLabel || '')}
                  </span>{' '}
                  จำนวน{' '}
                  <span className="border-b border-dotted border-black px-2 inline-block min-w-[40px] text-center">
                    {privateDetail?.otherDays ? toThaiNumerals(privateDetail.otherDays) : ''}
                  </span>{' '}
                  วัน
                </div>
              </div>
            </div>

            <div className="space-y-0.5 pt-1">
              <p>ตามสำเนาใบลาที่แนบมาพร้อมนี้ จำนวน ๑ ฉบับ</p>
              <p className="indent-16">จึงเรียนมาเพื่อโปรดพิจารณาอนุญาต</p>
            </div>

            <div className="flex justify-end pt-2">
              <div className="w-[54%] space-y-3 text-[18px]">
                <div className="space-y-0.5 text-center">
                  <p>(ลงชื่อ)....................................................ผู้ขอเดินทาง</p>
                  <p>({requesterName})</p>
                  <p className="text-left">ตำแหน่ง {requesterPosition}</p>
                </div>

                <div className="space-y-0.5 text-center pt-1">
                  <p>(ลงชื่อ)....................................................ผู้บังคับบัญชาชั้นต้น</p>
                  <p>({leaveRequest?.supervisorName || '........................................'})</p>
                  <p className="text-left">
                    ตำแหน่ง{' '}
                    {toThaiNumerals(leaveRequest?.supervisorPosition || 'สาธารณสุขอำเภอดอนพุด')}
                  </p>
                </div>
              </div>
            </div>

            <table className="w-full border-collapse border border-black text-[17px] mt-3">
              <thead>
                <tr>
                  <th className="border border-black py-1.5 px-3 text-center w-1/2">
                    ความเห็นผู้บังคับบัญชา
                  </th>
                  <th className="border border-black py-1.5 px-3 text-center w-1/2">
                    คำสั่งของผู้ว่าราชการจังหวัดสระบุรี
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="border border-black p-3 space-y-1.5 align-top">
                    <p>[ ] เห็นสมควรอนุญาต</p>
                    <p>[ ] ไม่เห็นสมควรอนุญาต เนื่องจาก ...............................</p>
                    <p className="border-b border-dotted border-black pt-3" />
                    <div className="pt-3 text-center space-y-0.5">
                      <p>(ลงชื่อ)..............................................นพ.สสจ.</p>
                      <p>(........................................................)</p>
                      <p className="text-left">ตำแหน่ง................................................</p>
                      <p className="text-left">วันที่....................................................</p>
                    </div>
                  </td>
                  <td className="border border-black p-3 space-y-1.5 align-top">
                    <p>[ ] อนุญาต</p>
                    <p>[ ] ไม่อนุญาต เนื่องจาก ..........................................</p>
                    <p className="border-b border-dotted border-black pt-3" />
                    <div className="pt-3 text-center space-y-0.5">
                      <p>(ลงชื่อ)..............................................ผู้ว่าราชการจังหวัด</p>
                      <p>(........................................................)</p>
                      <p className="text-left">ตำแหน่ง................................................</p>
                      <p className="text-left">วันที่....................................................</p>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
