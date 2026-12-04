import React, { useMemo, useState } from 'react';
import { doc, getDoc, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  DatabaseBackup,
  Download,
  FileJson,
  FileSpreadsheet,
  History,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { db } from '../lib/firebase';
import {
  analyzeRestorePlan,
  buildBackupArchive,
  downloadTextFile,
  generateLeaveRequestsCsv,
  generateStaffCsv,
  ISO_DATE_REGEX,
  sanitizeLeavePrivateForRestore,
  sanitizeLeaveRequestForRestore,
  sanitizeStaffPrivateForRestore,
  sanitizeStaffPublicForRestore,
  sanitizeSystemSettingsForRestore,
  VALID_FIRESTORE_ID_REGEX,
  verifyBackupArchive,
} from '../lib/backupUtils';
import { getCurrentFiscalYear } from '../lib/thaiDate';
import type {
  BackupLog,
  LeaveRequest,
  LeaveRequestPrivateDetails,
  StaffPrivatePII,
  StaffPublicProfile,
  SystemBackupArchive,
  SystemSettings,
} from '../types/leave';

interface JsonBackupRestorePanelProps {
  currentStaff: StaffPublicProfile;
  staffList: StaffPublicProfile[];
  leaveRequests: LeaveRequest[];
  systemSettings: SystemSettings | null;
  departments: string[];
  backupLogs: BackupLog[];
  userEmail: string;
  onStatus: (banner: { type: 'ok' | 'err'; text: string } | null) => void;
}

type RestoreMode = 'merge' | 'replace';

async function fetchInChunks<T, R>(
  items: T[],
  chunkSize: number,
  fetcher: (item: T) => Promise<R>,
  onProgress?: (done: number, total: number) => void
): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    const slice = items.slice(i, i + chunkSize);
    const chunkRes = await Promise.all(slice.map(fetcher));
    results.push(...chunkRes);
    onProgress?.(Math.min(items.length, i + slice.length), items.length);
  }
  return results;
}

function formatFirestoreFailure(error: unknown, fallback: string): string {
  const msg = error instanceof Error ? error.message : String(error);
  console.error('JSON Backup/Restore Firestore Error:', error);
  if (msg.includes('Missing or insufficient permissions') || msg.includes('PERMISSION_DENIED')) {
    return 'สิทธิ์ในฐานข้อมูลไม่เพียงพอ กรุณาตรวจสอบว่าบัญชีของคุณได้รับการแต่งตั้งเป็นผู้ดูแลระบบในฐานข้อมูลแล้ว';
  }
  return `${fallback}: ${msg}`;
}

export const JsonBackupRestorePanel: React.FC<JsonBackupRestorePanelProps> = ({
  currentStaff,
  staffList,
  leaveRequests,
  systemSettings,
  departments,
  backupLogs,
  userEmail,
  onStatus,
}) => {
  // Export options
  const [exportFiscalScope, setExportFiscalScope] = useState<'all' | number>('all');
  const [exportIncludeSettings, setExportIncludeSettings] = useState(true);
  const [exportIncludeStaff, setExportIncludeStaff] = useState(true);
  const [exportIncludeLeaves, setExportIncludeLeaves] = useState(true);
  const [backingUp, setBackingUp] = useState(false);
  const [exportProgressText, setExportProgressText] = useState('');
  const [lastBackupSummary, setLastBackupSummary] = useState<{
    filename: string;
    checksumSha256: string;
    exportedAt: string;
    staffCount: number;
    leaveCount: number;
  } | null>(null);
  const [copiedHash, setCopiedHash] = useState(false);

  // Restore options
  const [isDragging, setIsDragging] = useState(false);
  const [restorePreview, setRestorePreview] = useState<{
    filename: string;
    fileSizeBytes: number;
    validStructure: boolean;
    checksumValid: boolean;
    archive: SystemBackupArchive | null;
    error?: string;
  } | null>(null);
  const [restoreMode, setRestoreMode] = useState<RestoreMode>('merge');
  const [restoreSettings, setRestoreSettings] = useState(true);
  const [restoreStaff, setRestoreStaff] = useState(true);
  const [restoreLeaves, setRestoreLeaves] = useState(true);
  const [allowChecksumMismatch, setAllowChecksumMismatch] = useState(false);
  const [restoreConfirmed, setRestoreConfirmed] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restoreProgressText, setRestoreProgressText] = useState('');

  const availableFiscalYears = useMemo(() => {
    const set = new Set<number>([getCurrentFiscalYear()]);
    leaveRequests.forEach((r) => set.add(r.fiscalYear));
    if (systemSettings?.activeFiscalYear) set.add(systemSettings.activeFiscalYear);
    return Array.from(set).sort((a, b) => b - a);
  }, [leaveRequests, systemSettings]);

  const scopedLeavesForExport = useMemo(() => {
    if (!exportIncludeLeaves) return [];
    if (exportFiscalScope === 'all') return leaveRequests;
    return leaveRequests.filter((r) => r.fiscalYear === exportFiscalScope);
  }, [exportIncludeLeaves, exportFiscalScope, leaveRequests]);

  const dryRunPlan = useMemo(() => {
    if (!restorePreview?.validStructure || !restorePreview.archive) return null;
    return analyzeRestorePlan({
      archive: restorePreview.archive,
      existingStaffUids: new Set(staffList.map((s) => s.uid)),
      existingLeaveIds: new Set(leaveRequests.map((r) => r.requestId)),
      currentAdminUid: currentStaff.uid,
      restoreSettings,
      restoreStaff,
      restoreLeaves,
      mode: restoreMode,
    });
  }, [
    restorePreview,
    staffList,
    leaveRequests,
    currentStaff.uid,
    restoreSettings,
    restoreStaff,
    restoreLeaves,
    restoreMode,
  ]);

  const logBackupAction = async (params: {
    actionType: BackupLog['actionType'];
    staffCount: number;
    leaveRequestCount: number;
    settingsIncluded: boolean;
    checksumSha256: string;
    note: string;
  }) => {
    const backupId = `bk_${Date.now()}`;
    await setDoc(doc(db, 'backup_logs', backupId), {
      backupId,
      actionType: params.actionType,
      createdByUid: currentStaff.uid,
      createdByName: currentStaff.fullName.slice(0, 120),
      staffCount: Math.max(0, Math.round(params.staffCount)),
      leaveRequestCount: Math.max(0, Math.round(params.leaveRequestCount)),
      settingsIncluded: params.settingsIncluded,
      checksumSha256: params.checksumSha256.slice(0, 128),
      note: params.note.slice(0, 400),
      createdAt: serverTimestamp(),
    });
  };

  const handleExportJson = async () => {
    if (!exportIncludeSettings && !exportIncludeStaff && !exportIncludeLeaves) {
      onStatus({ type: 'err', text: 'กรุณาเลือกข้อมูลอย่างน้อย 1 หมวดก่อนส่งออกไฟล์ .json' });
      return;
    }

    setBackingUp(true);
    setExportProgressText('กำลังเตรียมข้อมูล...');
    onStatus(null);

    try {
      const targetStaff = exportIncludeStaff ? staffList : [];
      const targetLeaves = scopedLeavesForExport;

      let staffPrivateDocs: StaffPrivatePII[] = [];
      if (targetStaff.length > 0) {
        setExportProgressText(`กำลังดึงข้อมูลส่วนบุคคล (0/${targetStaff.length})...`);
        const fetchedPii = await fetchInChunks(
          targetStaff,
          15,
          async (s) => {
            try {
              const snap = await getDoc(doc(db, 'staff_private', s.uid));
              return snap.exists() ? (snap.data() as StaffPrivatePII) : null;
            } catch {
              return null;
            }
          },
          (done, total) => setExportProgressText(`กำลังดึงข้อมูลส่วนบุคคล (${done}/${total})...`)
        );
        staffPrivateDocs = fetchedPii.filter((p): p is StaffPrivatePII => p !== null);
      }

      let leaveBundles: Array<{
        request: LeaveRequest;
        privateDetails: LeaveRequestPrivateDetails | null;
      }> = [];
      if (targetLeaves.length > 0) {
        setExportProgressText(`กำลังดึงรายละเอียดใบลา (0/${targetLeaves.length})...`);
        leaveBundles = await fetchInChunks(
          targetLeaves,
          15,
          async (req) => {
            let priv: LeaveRequestPrivateDetails | null = null;
            try {
              const snap = await getDoc(doc(db, 'leave_requests', req.requestId, 'private', 'details'));
              if (snap.exists()) priv = snap.data() as LeaveRequestPrivateDetails;
            } catch {
              // Private doc optional
            }
            return { request: req, privateDetails: priv };
          },
          (done, total) => setExportProgressText(`กำลังดึงรายละเอียดใบลา (${done}/${total})...`)
        );
      }

      setExportProgressText('กำลังสร้างลายนิ้วมือ SHA-256 และไฟล์ .json...');
      const archive = await buildBackupArchive({
        exportedBy: {
          uid: currentStaff.uid,
          name: currentStaff.fullName,
          email: userEmail,
        },
        systemSettings: exportIncludeSettings ? systemSettings : null,
        staffDirectory: targetStaff,
        staffPrivate: staffPrivateDocs,
        leaveBundles,
      });

      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      const scopeSlug = exportFiscalScope === 'all' ? 'full' : `fy${exportFiscalScope}`;
      const filename = `donphut-leave-backup-${scopeSlug}-${stamp}.json`;

      downloadTextFile(
        filename,
        JSON.stringify(archive, null, 2),
        'application/json;charset=utf-8'
      );

      setLastBackupSummary({
        filename,
        checksumSha256: archive.checksumSha256,
        exportedAt: archive.exportedAt,
        staffCount: archive.counts.staffDirectory,
        leaveCount: archive.counts.leaveRequests,
      });

      await logBackupAction({
        actionType: 'export_json',
        staffCount: archive.counts.staffDirectory,
        leaveRequestCount: archive.counts.leaveRequests,
        settingsIncluded: archive.counts.systemSettings > 0,
        checksumSha256: archive.checksumSha256,
        note:
          exportFiscalScope === 'all'
            ? `สำรองข้อมูลทั้งหมด .json (บุคลากร ${archive.counts.staffDirectory} คน, ใบลา ${archive.counts.leaveRequests} รายการ)`
            : `สำรองข้อมูลปีงบประมาณ ${exportFiscalScope} .json (บุคลากร ${archive.counts.staffDirectory} คน, ใบลา ${archive.counts.leaveRequests} รายการ)`,
      });

      onStatus({
        type: 'ok',
        text: `ส่งออกไฟล์ ${filename} เรียบร้อยแล้ว (SHA-256: ${archive.checksumSha256.slice(0, 12)}...)`,
      });
    } catch (error) {
      onStatus({
        type: 'err',
        text: formatFirestoreFailure(error, 'ไม่สามารถสำรองข้อมูล .json ได้'),
      });
    } finally {
      setBackingUp(false);
      setExportProgressText('');
    }
  };

  const handleExportCsv = async (target: 'staff' | 'leaves') => {
    setBackingUp(true);
    onStatus(null);
    const stamp = new Date().toISOString().slice(0, 10);
    try {
      if (target === 'staff') {
        const csv = generateStaffCsv(staffList);
        downloadTextFile(`donphut-staff-summary-${stamp}.csv`, csv, 'text/csv;charset=utf-8');
        await logBackupAction({
          actionType: 'export_csv',
          staffCount: staffList.length,
          leaveRequestCount: 0,
          settingsIncluded: false,
          checksumSha256: `csv_staff_${Date.now()}`,
          note: `ส่งออกรายงานวันลาบุคลากร CSV (${staffList.length} คน)`,
        });
      } else {
        const csv = generateLeaveRequestsCsv(leaveRequests);
        downloadTextFile(`donphut-leave-requests-${stamp}.csv`, csv, 'text/csv;charset=utf-8');
        await logBackupAction({
          actionType: 'export_csv',
          staffCount: 0,
          leaveRequestCount: leaveRequests.length,
          settingsIncluded: false,
          checksumSha256: `csv_leaves_${Date.now()}`,
          note: `ส่งออกทะเบียนคำขอการลา CSV (${leaveRequests.length} รายการ)`,
        });
      }
      onStatus({ type: 'ok', text: 'ส่งออกไฟล์รายงาน CSV (รองรับภาษาไทยใน Excel) เรียบร้อยแล้ว' });
    } catch (error) {
      onStatus({
        type: 'err',
        text: formatFirestoreFailure(error, 'ไม่สามารถส่งออกไฟล์ CSV ได้'),
      });
    } finally {
      setBackingUp(false);
    }
  };

  const processRestoreFile = async (file: File) => {
    setRestoreConfirmed(false);
    setAllowChecksumMismatch(false);

    if (file.size > 25 * 1024 * 1024) {
      setRestorePreview({
        filename: file.name,
        fileSizeBytes: file.size,
        validStructure: false,
        checksumValid: false,
        archive: null,
        error: 'ขนาดไฟล์เกิน 25 MB ไม่สามารถนำเข้าผ่านเบราว์เซอร์ได้',
      });
      return;
    }

    const text = await file.text();
    const verified = await verifyBackupArchive(text);
    setRestorePreview({
      filename: file.name,
      fileSizeBytes: file.size,
      ...verified,
    });
  };

  const handleSelectRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await processRestoreFile(file);
  };

  const handleDropFile = async (e: React.DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    await processRestoreFile(file);
  };

  const handleCopyHash = async (hash: string) => {
    try {
      await navigator.clipboard.writeText(hash);
      setCopiedHash(true);
      setTimeout(() => setCopiedHash(false), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  const handleExecuteRestore = async () => {
    if (!restorePreview?.validStructure || !restorePreview.archive || !restoreConfirmed) return;
    if (!restorePreview.checksumValid && !allowChecksumMismatch) return;
    if (!restoreSettings && !restoreStaff && !restoreLeaves) {
      onStatus({ type: 'err', text: 'กรุณาเลือกข้อมูลที่ต้องการนำกลับอย่างน้อย 1 หมวด' });
      return;
    }

    const archive = restorePreview.archive;
    setRestoring(true);
    setRestoreProgressText('กำลังตรวจสอบและเตรียมรายการนำเข้า...');
    onStatus(null);

    try {
      type BatchOp = (batch: ReturnType<typeof writeBatch>) => void;
      const phase1Ops: BatchOp[] = [];

      if (restoreSettings && archive.data.systemSettings) {
        const sanitizedSettings = sanitizeSystemSettingsForRestore(
          archive.data.systemSettings,
          currentStaff.uid,
          currentStaff.fullName
        );
        phase1Ops.push((batch) => {
          batch.set(doc(db, 'system_settings', 'general'), {
            ...sanitizedSettings,
            updatedAt: serverTimestamp(),
          });
        });
      }

      const existingStaffUids = new Set(staffList.map((s) => s.uid));
      const archiveStaffUids = new Set<string>();
      const availableRequesterUids = new Set<string>(
        restoreMode === 'merge' ? existingStaffUids : [currentStaff.uid]
      );

      let staffRestoredCount = 0;

      if (restoreStaff) {
        for (const s of archive.data.staffDirectory) {
          if (!s || typeof s.uid !== 'string' || !VALID_FIRESTORE_ID_REGEX.test(s.uid)) continue;
          archiveStaffUids.add(s.uid);
          availableRequesterUids.add(s.uid);
          staffRestoredCount += 1;

          const payload = sanitizeStaffPublicForRestore(s);
          if (existingStaffUids.has(s.uid)) {
            phase1Ops.push((batch) =>
              batch.update(doc(db, 'staff_directory', s.uid), {
                ...payload,
                updatedAt: serverTimestamp(),
              })
            );
          } else {
            phase1Ops.push((batch) =>
              batch.set(doc(db, 'staff_directory', s.uid), {
                ...payload,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              })
            );
          }
        }

        for (const p of archive.data.staffPrivate) {
          if (
            !p ||
            typeof p.uid !== 'string' ||
            !VALID_FIRESTORE_ID_REGEX.test(p.uid) ||
            typeof p.email !== 'string' ||
            p.email.trim().length < 3
          ) {
            continue;
          }
          const privPayload = sanitizeStaffPrivateForRestore(p);
          phase1Ops.push((batch) =>
            batch.set(doc(db, 'staff_private', p.uid), {
              ...privPayload,
              updatedAt: serverTimestamp(),
            })
          );
        }
      } else {
        existingStaffUids.forEach((uid) => availableRequesterUids.add(uid));
      }

      const existingLeaveIds = new Set(leaveRequests.map((r) => r.requestId));
      const archiveLeaveIds = new Set<string>();
      const phase2Ops: BatchOp[] = [];
      let leavesRestoredCount = 0;

      if (restoreLeaves) {
        archive.data.leaveRequests.forEach((bundle, idx) => {
          const r = bundle?.request;
          if (
            !r ||
            typeof r.requestId !== 'string' ||
            !VALID_FIRESTORE_ID_REGEX.test(r.requestId) ||
            typeof r.requesterUid !== 'string' ||
            !availableRequesterUids.has(r.requesterUid) ||
            typeof r.startDate !== 'string' ||
            !ISO_DATE_REGEX.test(r.startDate) ||
            typeof r.endDate !== 'string' ||
            !ISO_DATE_REGEX.test(r.endDate)
          ) {
            return;
          }

          archiveLeaveIds.add(r.requestId);
          leavesRestoredCount += 1;

          const reqPayload = sanitizeLeaveRequestForRestore(r);
          if (existingLeaveIds.has(r.requestId)) {
            phase2Ops.push((batch) =>
              batch.update(doc(db, 'leave_requests', r.requestId), {
                ...reqPayload,
                updatedAt: serverTimestamp(),
              })
            );
          } else {
            phase2Ops.push((batch) =>
              batch.set(doc(db, 'leave_requests', r.requestId), {
                ...reqPayload,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              })
            );
          }

          if (bundle.privateDetails) {
            const privPayload = sanitizeLeavePrivateForRestore(
              bundle.privateDetails,
              r.requesterUid,
              reqPayload.department
            );
            phase2Ops.push((batch) =>
              batch.set(doc(db, 'leave_requests', r.requestId, 'private', 'details'), {
                ...privPayload,
                updatedAt: serverTimestamp(),
              })
            );
          }

          phase2Ops.push((batch) =>
            batch.set(
              doc(
                db,
                'leave_requests',
                r.requestId,
                'audit_logs',
                `log_restore_${Date.now()}_${idx}`
              ),
              {
                actorUid: currentStaff.uid,
                actorName: currentStaff.fullName.slice(0, 120),
                action: 'system_restored',
                note: `นำกลับข้อมูลจากไฟล์ .json (${restorePreview.filename})`,
                createdAt: serverTimestamp(),
              }
            )
          );
        });
      }

      // Phase 3 (only in 'replace' mode): remove records absent from archive
      const phase3DeleteOps: BatchOp[] = [];
      if (restoreMode === 'replace') {
        if (restoreLeaves) {
          existingLeaveIds.forEach((id) => {
            if (!archiveLeaveIds.has(id)) {
              phase3DeleteOps.push((batch) =>
                batch.delete(doc(db, 'leave_requests', id, 'private', 'details'))
              );
              phase3DeleteOps.push((batch) =>
                batch.delete(doc(db, 'leave_requests', id))
              );
            }
          });
        }
        if (restoreStaff) {
          existingStaffUids.forEach((uid) => {
            if (uid !== currentStaff.uid && !archiveStaffUids.has(uid)) {
              phase3DeleteOps.push((batch) =>
                batch.delete(doc(db, 'staff_private', uid))
              );
              phase3DeleteOps.push((batch) =>
                batch.delete(doc(db, 'staff_directory', uid))
              );
            }
          });
        }
      }

      const CHUNK = 150;
      const totalBatches =
        Math.ceil(phase1Ops.length / CHUNK) +
        Math.ceil(phase2Ops.length / CHUNK) +
        Math.ceil(phase3DeleteOps.length / CHUNK);
      let completedBatches = 0;

      const commitChunks = async (ops: BatchOp[], label: string) => {
        for (let i = 0; i < ops.length; i += CHUNK) {
          completedBatches += 1;
          setRestoreProgressText(
            `${label} (ชุดที่ ${completedBatches}/${Math.max(1, totalBatches)})...`
          );
          const batch = writeBatch(db);
          ops.slice(i, i + CHUNK).forEach((fn) => fn(batch));
          await batch.commit();
        }
      };

      await commitChunks(phase1Ops, 'กำลังนำเข้าการตั้งค่าและบุคลากร');
      await commitChunks(phase2Ops, 'กำลังนำเข้าคำขอการลา');
      await commitChunks(phase3DeleteOps, 'กำลังปรับล้างรายการที่ไม่อยู่ในไฟล์สำรอง');

      await logBackupAction({
        actionType: 'restore_json',
        staffCount: staffRestoredCount,
        leaveRequestCount: leavesRestoredCount,
        settingsIncluded: Boolean(restoreSettings && archive.data.systemSettings),
        checksumSha256: archive.checksumSha256,
        note: `นำกลับข้อมูล .json โหมด${restoreMode === 'merge' ? 'ผสาน (Merge)' : 'แทนที่ (Replace)'} จาก ${restorePreview.filename} (บุคลากร ${staffRestoredCount}, ใบลา ${leavesRestoredCount})`,
      });

      setRestorePreview(null);
      setRestoreConfirmed(false);
      setAllowChecksumMismatch(false);
      onStatus({
        type: 'ok',
        text: `นำกลับข้อมูลจาก ${restorePreview.filename} สำเร็จ (บุคลากร ${staffRestoredCount} รายการ, ใบลา ${leavesRestoredCount} รายการ)`,
      });
    } catch (error) {
      onStatus({
        type: 'err',
        text: formatFirestoreFailure(error, 'เกิดข้อผิดพลาดระหว่างนำกลับข้อมูล .json'),
      });
    } finally {
      setRestoring(false);
      setRestoreProgressText('');
    }
  };

  const canExecuteRestore =
    Boolean(restorePreview?.validStructure && restorePreview.archive && restoreConfirmed) &&
    (Boolean(restorePreview?.checksumValid) || allowChecksumMismatch) &&
    (restoreSettings || restoreStaff || restoreLeaves) &&
    !restoring;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* LEFT CARD: JSON BACKUP & CSV EXPORT */}
      <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5">
        <div className="border-b border-slate-100 dark:border-slate-800 pb-4 flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <FileJson className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                สำรองข้อมูลระบบเป็นไฟล์ .json
              </h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              ส่งออกข้อมูลทั้งระบบพร้อมลายนิ้วมือ SHA-256 สำหรับเก็บรักษาและนำกลับเข้าฐานข้อมูลภายหลัง
            </p>
          </div>
          <Download className="w-5 h-5 text-teal-700 dark:text-teal-400 shrink-0" />
        </div>

        {/* Live Counts */}
        <div className="grid grid-cols-3 gap-3 text-center">
          <div className="border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 rounded-xl p-3">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">บุคลากร</p>
            <p className="text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {staffList.length}
            </p>
          </div>
          <div className="border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 rounded-xl p-3">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">คำขอการลา (ที่เลือก)</p>
            <p className="text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {scopedLeavesForExport.length}
            </p>
          </div>
          <div className="border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 rounded-xl p-3">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">หน่วยงาน</p>
            <p className="text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {departments.length}
            </p>
          </div>
        </div>

        {/* Export Scope Controls */}
        <div className="space-y-3 border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 rounded-xl p-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              ขอบเขตปีงบประมาณของใบลาที่ต้องการสำรอง
            </label>
            <select
              aria-label="ขอบเขตปีงบประมาณสำหรับสำรองข้อมูล"
              value={exportFiscalScope}
              onChange={(e) => {
                const v = e.target.value;
                setExportFiscalScope(v === 'all' ? 'all' : Number(v));
              }}
              className="w-full min-h-[42px] px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
            >
              <option value="all">สำรองข้อมูลทั้งหมดทุกปีงบประมาณ (แนะนำ)</option>
              {availableFiscalYears.map((fy) => (
                <option key={fy} value={fy}>
                  เฉพาะปีงบประมาณ พ.ศ. {fy}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 pt-1">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={exportIncludeSettings}
                onChange={(e) => setExportIncludeSettings(e.target.checked)}
                className="accent-teal-700 dark:accent-teal-500"
              />
              <span>รวมการตั้งค่าระบบและรายชื่อหน่วยสถานบริการ</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={exportIncludeStaff}
                onChange={(e) => setExportIncludeStaff(e.target.checked)}
                className="accent-teal-700 dark:accent-teal-500"
              />
              <span>รวมข้อมูลบุคลากร สิทธิวันลา และข้อมูลส่วนบุคคล (PII)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={exportIncludeLeaves}
                onChange={(e) => setExportIncludeLeaves(e.target.checked)}
                className="accent-teal-700 dark:accent-teal-500"
              />
              <span>รวมคำขอการลาทั้งหมดและรายละเอียดแนบในใบลา</span>
            </label>
          </div>
        </div>

        <button
          type="button"
          disabled={backingUp}
          onClick={() => void handleExportJson()}
          className="w-full min-h-[48px] px-4 py-2.5 bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 disabled:opacity-60 text-white text-sm font-medium rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
        >
          <DatabaseBackup className="w-4 h-4 shrink-0" />
          <span>
            {backingUp
              ? exportProgressText || 'กำลังรวบรวมข้อมูล...'
              : 'ดาวน์โหลดไฟล์สำรองระบบ (.json)'}
          </span>
        </button>

        {lastBackupSummary && (
          <div className="border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 rounded-xl p-3.5 text-xs space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-emerald-900 dark:text-emerald-200 inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                {lastBackupSummary.filename}
              </span>
              <button
                type="button"
                onClick={() => void handleCopyHash(lastBackupSummary.checksumSha256)}
                className="text-[11px] font-medium text-emerald-800 dark:text-emerald-300 hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <Copy className="w-3 h-3" />
                <span>{copiedHash ? 'คัดลอกแล้ว' : 'คัดลอก SHA-256'}</span>
              </button>
            </div>
            <p className="text-emerald-800 dark:text-emerald-300 font-mono-tabular break-all text-[11px]">
              SHA-256: {lastBackupSummary.checksumSha256}
            </p>
          </div>
        )}

        {/* Secondary CSV Exports */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            ส่งออกไฟล์รายงานตารางสำหรับเปิดใน Excel (.csv)
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={backingUp}
              onClick={() => void handleExportCsv('staff')}
              className="min-h-[42px] px-3.5 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-medium rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
              <span>สรุปวันลาบุคลากร (CSV)</span>
            </button>

            <button
              type="button"
              disabled={backingUp}
              onClick={() => void handleExportCsv('leaves')}
              className="min-h-[42px] px-3.5 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-medium rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
              <span>ทะเบียนใบลาทั้งหมด (CSV)</span>
            </button>
          </div>
        </div>
      </div>

      {/* RIGHT CARD: JSON RESTORE WITH DRY-RUN PREVIEW */}
      <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5">
        <div className="border-b border-slate-100 dark:border-slate-800 pb-4 flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <RefreshCw className="w-4 h-4 text-slate-700 dark:text-slate-300 shrink-0" />
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                นำกลับข้อมูลจากไฟล์สำรอง (.json)
              </h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              ลากวางหรือเลือกไฟล์ .json เพื่อตรวจสอบ Checksum SHA-256 และเปรียบเทียบรายการก่อนนำเข้าจริง
            </p>
          </div>
          <Upload className="w-5 h-5 text-slate-700 dark:text-slate-300 shrink-0" />
        </div>

        <label
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => void handleDropFile(e)}
          className={`block border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-colors ${
            isDragging
              ? 'border-teal-600 dark:border-teal-400 bg-teal-50/60 dark:bg-teal-950/30'
              : 'border-slate-200 dark:border-slate-700 hover:border-teal-600 dark:hover:border-teal-500'
          }`}
        >
          <input
            type="file"
            accept=".json,application/json"
            onChange={(e) => void handleSelectRestoreFile(e)}
            className="sr-only"
          />
          <Upload className="w-6 h-6 text-slate-400 dark:text-slate-500 mx-auto mb-2" />
          <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
            คลิกเลือก หรือลากไฟล์สำรองข้อมูล (.json) มาวางที่นี่
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            รองรับไฟล์สคีมา donphut-leave-v1 · ตรวจสอบความสมบูรณ์ SHA-256 อัตโนมัติ
          </p>
        </label>

        {restorePreview && (
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3.5 bg-slate-50/70 dark:bg-slate-950/60 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
              <div>
                <p className="font-semibold text-slate-900 dark:text-slate-100">
                  {restorePreview.filename}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  ขนาด {(restorePreview.fileSizeBytes / 1024).toFixed(1)} KB
                </p>
              </div>
              {restorePreview.validStructure && (
                <span
                  className={`inline-flex items-center gap-1 font-medium ${
                    restorePreview.checksumValid
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {restorePreview.checksumValid ? (
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                  )}
                  <span>
                    {restorePreview.checksumValid
                      ? 'SHA-256 ถูกต้องสมบูรณ์'
                      : 'Checksum ไม่ตรงกับต้นฉบับ'}
                  </span>
                </span>
              )}
            </div>

            {!restorePreview.validStructure || !restorePreview.archive ? (
              <p className="text-rose-700 dark:text-rose-400 font-medium">{restorePreview.error}</p>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-slate-700 dark:text-slate-300 tabular-nums">
                  <p>
                    วันที่สำรอง:{' '}
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {restorePreview.archive.exportedAt.slice(0, 16).replace('T', ' ')}
                    </span>
                  </p>
                  <p>
                    ผู้สำรอง:{' '}
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {restorePreview.archive.exportedBy?.name || '-'}
                    </span>
                  </p>
                  <p>
                    บุคลากรในไฟล์:{' '}
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {restorePreview.archive.counts.staffDirectory} คน
                    </span>
                  </p>
                  <p>
                    คำขอการลาในไฟล์:{' '}
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {restorePreview.archive.counts.leaveRequests} รายการ
                    </span>
                  </p>
                </div>

                {/* Restore Mode Selector */}
                <div className="space-y-1.5 border-t border-slate-200 dark:border-slate-800 pt-3">
                  <p className="font-semibold text-slate-800 dark:text-slate-200">รูปแบบการนำกลับข้อมูล</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setRestoreMode('merge');
                        setRestoreConfirmed(false);
                      }}
                      className={`p-2.5 text-left rounded-xl border transition-colors cursor-pointer ${
                        restoreMode === 'merge'
                          ? 'border-teal-700 dark:border-teal-500 bg-teal-50/70 dark:bg-teal-950/40 text-slate-900 dark:text-slate-100'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      <p className="font-semibold">ผสานและอัปเดต (Merge)</p>
                      <p className="text-[11px] opacity-80 mt-0.5">
                        เพิ่มรายการใหม่ + อัปเดตทับรหัสที่ตรงกัน (ปลอดภัย แนะนำ)
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setRestoreMode('replace');
                        setRestoreConfirmed(false);
                      }}
                      className={`p-2.5 text-left rounded-xl border transition-colors cursor-pointer ${
                        restoreMode === 'replace'
                          ? 'border-rose-600 dark:border-rose-500 bg-rose-50/70 dark:bg-rose-950/40 text-slate-900 dark:text-slate-100'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      <p className="font-semibold">แทนที่ฐานข้อมูล (Replace)</p>
                      <p className="text-[11px] opacity-80 mt-0.5">
                        นำเข้าตามไฟล์และลบรายการที่ไม่มีในไฟล์สำรอง
                      </p>
                    </button>
                  </div>
                </div>

                {/* Section Checkboxes */}
                <div className="space-y-1.5 border-t border-slate-200 dark:border-slate-800 pt-2.5 text-slate-700 dark:text-slate-300">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={restoreSettings}
                      onChange={(e) => setRestoreSettings(e.target.checked)}
                      className="accent-teal-700 dark:accent-teal-500"
                    />
                    <span>กู้คืนการตั้งค่าระบบและรายชื่อหน่วยบริการ</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={restoreStaff}
                      onChange={(e) => setRestoreStaff(e.target.checked)}
                      className="accent-teal-700 dark:accent-teal-500"
                    />
                    <span>กู้คืนข้อมูลบุคลากรและข้อมูลส่วนบุคคล (PII)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={restoreLeaves}
                      onChange={(e) => setRestoreLeaves(e.target.checked)}
                      className="accent-teal-700 dark:accent-teal-500"
                    />
                    <span>กู้คืนคำขอการลาและรายละเอียดประกอบใบลา</span>
                  </label>
                </div>

                {/* Live Dry-Run Analysis */}
                {dryRunPlan && (
                  <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-xl p-3 space-y-1.5 tabular-nums">
                    <p className="font-semibold text-slate-800 dark:text-slate-200">
                      สรุปแผนการนำเข้าจริง (Dry-Run Preview)
                    </p>
                    {restoreSettings && (
                      <p className="text-slate-600 dark:text-slate-400">
                        · ตั้งค่าระบบ:{' '}
                        {dryRunPlan.hasSettings ? 'จะอัปเดตทับจากไฟล์สำรอง' : 'ไม่มีข้อมูลในไฟล์'}
                      </p>
                    )}
                    {restoreStaff && (
                      <p className="text-slate-600 dark:text-slate-400">
                        · บุคลากร: เพิ่มใหม่ {dryRunPlan.staffToCreate} · อัปเดต{' '}
                        {dryRunPlan.staffToUpdate}
                        {dryRunPlan.staffSkipped > 0 ? ` · ข้าม ${dryRunPlan.staffSkipped}` : ''}
                        {dryRunPlan.staffToDeleteInReplace > 0
                          ? ` · ลบออก ${dryRunPlan.staffToDeleteInReplace}`
                          : ''}
                      </p>
                    )}
                    {restoreLeaves && (
                      <p className="text-slate-600 dark:text-slate-400">
                        · ใบลา: เพิ่มใหม่ {dryRunPlan.leavesToCreate} · อัปเดต{' '}
                        {dryRunPlan.leavesToUpdate}
                        {dryRunPlan.leavesSkipped > 0 ? ` · ข้าม ${dryRunPlan.leavesSkipped}` : ''}
                        {dryRunPlan.leavesToDeleteInReplace > 0
                          ? ` · ลบออก ${dryRunPlan.leavesToDeleteInReplace}`
                          : ''}
                      </p>
                    )}
                  </div>
                )}

                {!restorePreview.checksumValid && (
                  <label className="flex items-start gap-2 text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-xl p-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowChecksumMismatch}
                      onChange={(e) => setAllowChecksumMismatch(e.target.checked)}
                      className="mt-0.5 accent-amber-600"
                    />
                    <span>
                      ไฟล์นี้มีการแก้ไขภายนอกหรือ Checksum ไม่ตรงกัน — ยืนยันว่าต้องการนำเข้าไฟล์นี้ต่อไป
                    </span>
                  </label>
                )}

                <label className="flex items-center gap-2 font-medium text-slate-900 dark:text-slate-100 border-t border-slate-200 dark:border-slate-800 pt-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={restoreConfirmed}
                    onChange={(e) => setRestoreConfirmed(e.target.checked)}
                    className="accent-teal-700 dark:accent-teal-500"
                  />
                  <span>
                    {restoreMode === 'replace'
                      ? 'ยืนยันการแทนที่ฐานข้อมูลทั้งหมดตามไฟล์สำรองนี้'
                      : 'ยืนยันการนำกลับและอัปเดตข้อมูลที่ตรงกัน'}
                  </span>
                </label>

                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={!canExecuteRestore}
                    onClick={() => void handleExecuteRestore()}
                    className={`flex-1 min-h-[44px] px-4 py-2 disabled:opacity-50 text-white text-xs font-medium rounded-xl cursor-pointer transition-colors ${
                      restoreMode === 'replace'
                        ? 'bg-rose-700 hover:bg-rose-800 dark:bg-rose-600 dark:hover:bg-rose-500'
                        : 'bg-slate-900 hover:bg-slate-800 dark:bg-teal-600 dark:hover:bg-teal-500'
                    }`}
                  >
                    {restoring
                      ? restoreProgressText || 'กำลังนำกลับข้อมูล...'
                      : 'เริ่มนำกลับข้อมูล (.json) เข้าฐานข้อมูล'}
                  </button>
                  <button
                    type="button"
                    disabled={restoring}
                    onClick={() => {
                      setRestorePreview(null);
                      setRestoreConfirmed(false);
                      setAllowChecksumMismatch(false);
                    }}
                    className="min-h-[44px] px-3.5 py-2 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium rounded-xl cursor-pointer"
                  >
                    ยกเลิก
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* BOTTOM AUDIT TRAIL */}
      <div className="lg:col-span-12 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              ประวัติการสำรองและนำกลับข้อมูล (Backup & Restore Audit Trail)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              บันทึกถาวรไม่สามารถแก้ไขหรือลบย้อนหลังได้ เพื่อความปลอดภัยและการตรวจสอบย้อนหลัง
            </p>
          </div>
          <History className="w-5 h-5 text-slate-400 dark:text-slate-500 shrink-0" />
        </div>

        {backupLogs.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            ยังไม่มีประวัติการสำรองข้อมูลในระบบ
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">วัน-เวลา</th>
                  <th className="py-3 px-4">กิจกรรม</th>
                  <th className="py-3 px-4">ผู้ดำเนินการ</th>
                  <th className="py-3 px-4">รายละเอียด</th>
                  <th className="py-3 px-4">Checksum / Fingerprint</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {backupLogs.map((log) => (
                  <tr key={log.backupId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4 tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {log.createdAt ? log.createdAt.toDate().toLocaleString('th-TH') : '-'}
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {log.actionType === 'export_json'
                        ? 'สำรองข้อมูล .json'
                        : log.actionType === 'export_csv'
                          ? 'ส่งออกรายงาน .csv'
                          : 'นำกลับข้อมูล .json'}
                    </td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {log.createdByName}
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-400">
                      {log.note || '-'}
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {log.checksumSha256.slice(0, 16)}...
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
