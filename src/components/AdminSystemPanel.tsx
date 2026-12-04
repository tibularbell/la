import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ShieldAlert,
  ShieldCheck,
  Settings,
  DatabaseBackup,
  Pencil,
  Trash2,
  UserPlus,
  Plus,
  X,
  CheckCircle2,
  AlertTriangle,
  Search,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { JsonBackupRestorePanel } from './JsonBackupRestorePanel';
import { formatThaiDateShort } from '../lib/thaiDate';
import {
  DEFAULT_SYSTEM_SETTINGS,
  LEAVE_STATUS_LABELS,
  LEAVE_TYPE_LABELS,
  MAX_LENGTHS,
} from '../types/leave';
import type {
  AdminMarker,
  BackupLog,
  EmploymentType,
  LeaveRequest,
  LeaveRequestPrivateDetails,
  LeaveStatus,
  LeaveType,
  StaffPrivatePII,
  StaffPublicProfile,
  StaffRole,
  SystemSettings,
} from '../types/leave';

interface AdminSystemPanelProps {
  currentStaff: StaffPublicProfile;
  staffList: StaffPublicProfile[];
  leaveRequests: LeaveRequest[];
  systemSettings: SystemSettings | null;
  departments: string[];
  isAdmin: boolean;
  isBootstrapAdmin: boolean;
  userEmail: string;
}

type AdminSubTab = 'settings' | 'editor' | 'backup';

const EMPLOYMENT_TYPES: EmploymentType[] = [
  'ข้าราชการ',
  'พนักงานราชการ',
  'ลูกจ้างประจำ',
  'พนักงานกระทรวงสาธารณสุข',
  'ลูกจ้างชั่วคราว',
];

const ROLE_LABELS: Record<StaffRole, string> = {
  staff: 'บุคลากรทั่วไป',
  verifier: 'ผู้ตรวจสอบสถิติ (HR)',
  supervisor: 'ผู้บังคับบัญชา / สสอ.',
  executive: 'ผู้บริหาร',
  admin: 'ผู้ดูแลระบบ',
};

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

export const AdminSystemPanel: React.FC<AdminSystemPanelProps> = ({
  currentStaff,
  staffList,
  leaveRequests,
  systemSettings,
  departments,
  isAdmin,
  isBootstrapAdmin,
  userEmail,
}) => {
  const [subTab, setSubTab] = useState<AdminSubTab>('settings');
  const [statusBanner, setStatusBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  // Admin management state
  const [adminMarkers, setAdminMarkers] = useState<AdminMarker[]>([]);
  const [grantUid, setGrantUid] = useState('');
  const [grantEmail, setGrantEmail] = useState('');
  const [grantBusy, setGrantBusy] = useState(false);

  // System settings state
  const [officeName, setOfficeName] = useState(
    systemSettings?.officeName ?? DEFAULT_SYSTEM_SETTINGS.officeName
  );
  const [provinceName, setProvinceName] = useState(
    systemSettings?.provinceName ?? DEFAULT_SYSTEM_SETTINGS.provinceName
  );
  const [defaultDocumentPrefix, setDefaultDocumentPrefix] = useState(
    systemSettings?.defaultDocumentPrefix ?? DEFAULT_SYSTEM_SETTINGS.defaultDocumentPrefix
  );
  const [defaultAddressedTo, setDefaultAddressedTo] = useState(
    systemSettings?.defaultAddressedTo ?? DEFAULT_SYSTEM_SETTINGS.defaultAddressedTo
  );
  const [defaultSupervisorTitle, setDefaultSupervisorTitle] = useState(
    systemSettings?.defaultSupervisorTitle ?? DEFAULT_SYSTEM_SETTINGS.defaultSupervisorTitle
  );
  const [defaultAnnualVacationQuota, setDefaultAnnualVacationQuota] = useState(
    String(
      systemSettings?.defaultAnnualVacationQuota ??
        DEFAULT_SYSTEM_SETTINGS.defaultAnnualVacationQuota
    )
  );
  const [activeFiscalYear, setActiveFiscalYear] = useState(
    String(systemSettings?.activeFiscalYear ?? DEFAULT_SYSTEM_SETTINGS.activeFiscalYear)
  );
  const [autoNotifyOnSubmit, setAutoNotifyOnSubmit] = useState(
    systemSettings?.autoNotifyOnSubmit ?? DEFAULT_SYSTEM_SETTINGS.autoNotifyOnSubmit
  );
  const [deptList, setDeptList] = useState<string[]>(
    systemSettings?.departments ?? DEFAULT_SYSTEM_SETTINGS.departments
  );
  const [newDeptName, setNewDeptName] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  // Sync settings form when Firestore updates
  useEffect(() => {
    if (!systemSettings) return;
    setOfficeName(systemSettings.officeName);
    setProvinceName(systemSettings.provinceName);
    setDefaultDocumentPrefix(systemSettings.defaultDocumentPrefix);
    setDefaultAddressedTo(systemSettings.defaultAddressedTo);
    setDefaultSupervisorTitle(systemSettings.defaultSupervisorTitle);
    setDefaultAnnualVacationQuota(String(systemSettings.defaultAnnualVacationQuota));
    setActiveFiscalYear(String(systemSettings.activeFiscalYear));
    setAutoNotifyOnSubmit(systemSettings.autoNotifyOnSubmit);
    setDeptList(systemSettings.departments);
  }, [systemSettings]);

  // Editor state: Staff
  const [staffSearch, setStaffSearch] = useState('');
  const [editingStaffModal, setEditingStaffModal] = useState<{
    mode: 'create' | 'edit';
    uid: string;
    fullName: string;
    position: string;
    department: string;
    employmentType: EmploymentType;
    role: StaffRole;
    isActive: boolean;
    accumulatedVacationDays: string;
    annualVacationQuota: string;
    usedVacationDays: string;
    usedSickDays: string;
    usedPersonalDays: string;
    usedOtherDays: string;
    email: string;
    phone: string;
    contactAddress: string;
    age: string;
    hireDate: string;
    telegramChatId: string;
  } | null>(null);
  const [savingStaffModal, setSavingStaffModal] = useState(false);
  const [confirmDeleteStaffUid, setConfirmDeleteStaffUid] = useState<string | null>(null);

  // Editor state: Leave requests
  const [leaveSearch, setLeaveSearch] = useState('');
  const [editingLeaveModal, setEditingLeaveModal] = useState<{
    requestId: string;
    requesterUid: string;
    documentNo: string;
    requesterName: string;
    requesterPosition: string;
    department: string;
    leaveType: LeaveType;
    startDate: string;
    endDate: string;
    workingDays: string;
    fiscalYear: string;
    priorUsedDays: string;
    substituteName: string;
    status: LeaveStatus;
    verifierName: string;
    supervisorName: string;
    supervisorComment: string;
    hasPrivateDoc: boolean;
    writtenAt: string;
    addressedTo: string;
    reason: string;
    contactAddress: string;
    contactPhone: string;
    overseasCountry: string;
    overseasPurpose: string;
  } | null>(null);
  const [savingLeaveModal, setSavingLeaveModal] = useState(false);
  const [confirmDeleteLeaveId, setConfirmDeleteLeaveId] = useState<string | null>(null);

  // Backup & Restore audit logs
  const [backupLogs, setBackupLogs] = useState<BackupLog[]>([]);

  // Subscribe to admins (bootstrap admin only) & backup_logs
  useEffect(() => {
    if (!isAdmin) return;
    let unsubAdmins = () => {};
    if (isBootstrapAdmin) {
      const adminsQ = query(collection(db, 'admins'), where('uid', '>=', ''));
      unsubAdmins = onSnapshot(
        adminsQ,
        (snap) => {
          setAdminMarkers(snap.docs.map((d) => d.data() as AdminMarker));
        },
        () => {
          setAdminMarkers([]);
        }
      );
    }

    const logsQ = isBootstrapAdmin
      ? query(collection(db, 'backup_logs'), where('backupId', '>=', ''))
      : query(collection(db, 'backup_logs'), where('createdByUid', '==', currentStaff.uid));

    const unsubLogs = onSnapshot(
      logsQ,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as BackupLog);
        list.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
        setBackupLogs(list);
      },
      (err) => {
        console.warn('backup_logs subscription skipped:', err.message);
      }
    );

    return () => {
      unsubAdmins();
      unsubLogs();
    };
  }, [isAdmin, isBootstrapAdmin, currentStaff.uid]);

  // Auto-load email from staff_private when selecting a candidate to promote to Admin
  useEffect(() => {
    if (!grantUid) {
      setGrantEmail('');
      return;
    }
    let mounted = true;
    const loadEmail = async () => {
      try {
        const snap = await getDoc(doc(db, 'staff_private', grantUid));
        if (mounted && snap.exists()) {
          const data = snap.data() as StaffPrivatePII;
          if (data.email) setGrantEmail(data.email);
        }
      } catch {
        // Admin can still type email manually
      }
    };
    void loadEmail();
    return () => {
      mounted = false;
    };
  }, [grantUid]);

  const filteredStaff = useMemo(() => {
    const q = staffSearch.trim().toLowerCase();
    if (!q) return staffList;
    return staffList.filter((s) =>
      `${s.fullName} ${s.position} ${s.department} ${s.uid}`.toLowerCase().includes(q)
    );
  }, [staffList, staffSearch]);

  const filteredLeaves = useMemo(() => {
    const q = leaveSearch.trim().toLowerCase();
    if (!q) return leaveRequests;
    return leaveRequests.filter((r) =>
      `${r.requesterName} ${r.department} ${r.documentNo ?? ''} ${r.requestId}`
        .toLowerCase()
        .includes(q)
    );
  }, [leaveRequests, leaveSearch]);

  if (!isAdmin) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-2">
        <ShieldAlert className="w-8 h-8 text-rose-600 dark:text-rose-400 mx-auto" />
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">เฉพาะผู้ดูแลระบบเท่านั้น</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          บัญชีของคุณไม่มีสิทธิ์เข้าถึงส่วนตั้งค่าระบบและการสำรองข้อมูล
        </p>
      </div>
    );
  }

  // --- Handlers: Admin Grant / Revoke ---
  const handleGrantAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isBootstrapAdmin || !grantUid) return;
    const cleanEmail = grantEmail.trim().slice(0, 160);
    if (cleanEmail.length < 3 || !cleanEmail.includes('@')) {
      setStatusBanner({ type: 'err', text: 'กรุณาระบุอีเมล Google ของบุคลากรที่ต้องการแต่งตั้งให้ถูกต้อง' });
      return;
    }
    setGrantBusy(true);
    setStatusBanner(null);
    const batch = writeBatch(db);
    batch.set(doc(db, 'admins', grantUid), {
      uid: grantUid,
      email: cleanEmail,
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'staff_directory', grantUid), {
      role: 'admin',
      updatedAt: serverTimestamp(),
    });
    try {
      await batch.commit();
      setGrantUid('');
      setGrantEmail('');
      setStatusBanner({ type: 'ok', text: `แต่งตั้ง ${cleanEmail} เป็นผู้ดูแลระบบเรียบร้อยแล้ว` });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `admins/${grantUid}`);
    } finally {
      setGrantBusy(false);
    }
  };

  const handleRevokeAdmin = async (targetUid: string) => {
    if (!isBootstrapAdmin || targetUid === currentStaff.uid) return;
    setGrantBusy(true);
    setStatusBanner(null);
    try {
      await deleteDoc(doc(db, 'admins', targetUid));
      const targetStaff = staffList.find((s) => s.uid === targetUid);
      if (targetStaff) {
        await updateDoc(doc(db, 'staff_directory', targetUid), {
          role: 'staff',
          updatedAt: serverTimestamp(),
        });
      }
      setStatusBanner({ type: 'ok', text: 'เพิกถอนสิทธิ์ผู้ดูแลระบบเรียบร้อยแล้ว' });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `admins/${targetUid}`);
    } finally {
      setGrantBusy(false);
    }
  };

  // --- Handlers: System Settings ---
  const handleAddDepartment = () => {
    const clean = newDeptName.trim().slice(0, MAX_LENGTHS.department);
    if (clean.length < 2) return;
    if (deptList.includes(clean)) {
      setStatusBanner({ type: 'err', text: 'มีชื่อหน่วยสถานบริการนี้อยู่ในระบบแล้ว' });
      return;
    }
    if (deptList.length >= 30) {
      setStatusBanner({ type: 'err', text: 'รองรับหน่วยสถานบริการสูงสุด 30 หน่วย' });
      return;
    }
    setDeptList([...deptList, clean]);
    setNewDeptName('');
  };

  const handleSaveSystemSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanOffice = officeName.trim().slice(0, MAX_LENGTHS.officeName);
    const cleanProvince = provinceName.trim().slice(0, MAX_LENGTHS.provinceName);
    const cleanPrefix = defaultDocumentPrefix.trim().slice(0, MAX_LENGTHS.documentPrefix);
    const cleanAddressed = defaultAddressedTo.trim().slice(0, MAX_LENGTHS.addressedTo);
    const cleanSupervisor = defaultSupervisorTitle.trim().slice(0, MAX_LENGTHS.addressedTo);
    const parsedQuota = Math.min(30, Math.max(0, Number(defaultAnnualVacationQuota) || 10));
    const parsedFiscal = Math.min(2650, Math.max(2560, Math.round(Number(activeFiscalYear) || 2570)));
    const cleanDepts = deptList.map((d) => d.trim().slice(0, MAX_LENGTHS.department)).filter((d) => d.length >= 2);

    if (cleanOffice.length < 2 || cleanDepts.length === 0) {
      setStatusBanner({ type: 'err', text: 'กรุณากรอกชื่อหน่วยงานและมีหน่วยบริการอย่างน้อย 1 แห่ง' });
      return;
    }

    setSavingSettings(true);
    setStatusBanner(null);
    try {
      await setDoc(doc(db, 'system_settings', 'general'), {
        settingId: 'general',
        officeName: cleanOffice,
        provinceName: cleanProvince || 'จังหวัดสระบุรี',
        defaultDocumentPrefix: cleanPrefix || 'สบ ๐๔๓๒/ว',
        defaultAddressedTo: cleanAddressed || 'สาธารณสุขอำเภอดอนพุด',
        defaultSupervisorTitle: cleanSupervisor || 'สาธารณสุขอำเภอดอนพุด',
        defaultAnnualVacationQuota: parsedQuota,
        activeFiscalYear: parsedFiscal,
        departments: cleanDepts.slice(0, 30),
        autoNotifyOnSubmit,
        updatedByUid: currentStaff.uid,
        updatedByName: currentStaff.fullName.slice(0, MAX_LENGTHS.fullName),
        updatedAt: serverTimestamp(),
      });
      setStatusBanner({ type: 'ok', text: 'บันทึกการตั้งค่าระบบและหน่วยสถานบริการเรียบร้อยแล้ว' });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'system_settings/general');
    } finally {
      setSavingSettings(false);
    }
  };

  // --- Handlers: Staff Editor ---
  const openCreateStaffModal = () => {
    setEditingStaffModal({
      mode: 'create',
      uid: `staff_${Date.now()}`,
      fullName: '',
      position: 'นักวิชาการสาธารณสุขปฏิบัติการ',
      department: departments[0] ?? DEFAULT_SYSTEM_SETTINGS.departments[0],
      employmentType: 'ข้าราชการ',
      role: 'staff',
      isActive: true,
      accumulatedVacationDays: '10',
      annualVacationQuota: String(systemSettings?.defaultAnnualVacationQuota ?? 10),
      usedVacationDays: '0',
      usedSickDays: '0',
      usedPersonalDays: '0',
      usedOtherDays: '0',
      email: '',
      phone: '',
      contactAddress: '',
      age: '30',
      hireDate: '',
      telegramChatId: '',
    });
  };

  const openEditStaffModal = async (staff: StaffPublicProfile) => {
    let pii: Partial<StaffPrivatePII> = {};
    try {
      const snap = await getDoc(doc(db, 'staff_private', staff.uid));
      if (snap.exists()) pii = snap.data() as StaffPrivatePII;
    } catch {
      // Optional private record
    }
    setEditingStaffModal({
      mode: 'edit',
      uid: staff.uid,
      fullName: staff.fullName,
      position: staff.position,
      department: staff.department,
      employmentType: staff.employmentType,
      role: staff.role,
      isActive: staff.isActive,
      accumulatedVacationDays: String(staff.accumulatedVacationDays),
      annualVacationQuota: String(staff.annualVacationQuota),
      usedVacationDays: String(staff.usedVacationDays),
      usedSickDays: String(staff.usedSickDays),
      usedPersonalDays: String(staff.usedPersonalDays),
      usedOtherDays: String(staff.usedOtherDays),
      email: pii.email ?? '',
      phone: pii.phone ?? '',
      contactAddress: pii.contactAddress ?? '',
      age: pii.age ? String(pii.age) : '30',
      hireDate: pii.hireDate ?? '',
      telegramChatId: pii.telegramChatId ?? '',
    });
  };

  const handleSaveStaffModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStaffModal) return;
    const cleanUid = editingStaffModal.uid.trim();
    const cleanName = editingStaffModal.fullName.trim().slice(0, MAX_LENGTHS.fullName);
    const cleanPos = editingStaffModal.position.trim().slice(0, MAX_LENGTHS.position);
    const cleanDept = editingStaffModal.department.trim().slice(0, MAX_LENGTHS.department);

    if (!VALID_ID_REGEX.test(cleanUid) || cleanName.length < 2 || cleanPos.length < 2) {
      setStatusBanner({
        type: 'err',
        text: 'รหัส UID ต้องเป็นตัวอักษรภาษาอังกฤษ/ตัวเลข และกรอกชื่อ-ตำแหน่งให้ครบถ้วน',
      });
      return;
    }

    setSavingStaffModal(true);
    setStatusBanner(null);

    const publicData = {
      uid: cleanUid,
      fullName: cleanName,
      position: cleanPos,
      department: cleanDept,
      employmentType: editingStaffModal.employmentType,
      role: editingStaffModal.role,
      accumulatedVacationDays: Math.min(60, Math.max(0, Number(editingStaffModal.accumulatedVacationDays) || 0)),
      annualVacationQuota: Math.min(30, Math.max(0, Number(editingStaffModal.annualVacationQuota) || 0)),
      usedVacationDays: Math.min(90, Math.max(0, Number(editingStaffModal.usedVacationDays) || 0)),
      usedSickDays: Math.min(365, Math.max(0, Number(editingStaffModal.usedSickDays) || 0)),
      usedPersonalDays: Math.min(90, Math.max(0, Number(editingStaffModal.usedPersonalDays) || 0)),
      usedOtherDays: Math.min(365, Math.max(0, Number(editingStaffModal.usedOtherDays) || 0)),
      isActive: editingStaffModal.isActive,
      updatedAt: serverTimestamp(),
    };

    const batch = writeBatch(db);
    if (editingStaffModal.mode === 'create') {
      batch.set(doc(db, 'staff_directory', cleanUid), {
        ...publicData,
        createdAt: serverTimestamp(),
      });
    } else {
      batch.update(doc(db, 'staff_directory', cleanUid), publicData);
    }

    const cleanEmail = editingStaffModal.email.trim().slice(0, 160);
    if (cleanEmail.length >= 3) {
      batch.set(doc(db, 'staff_private', cleanUid), {
        uid: cleanUid,
        email: cleanEmail,
        phone: editingStaffModal.phone.trim().slice(0, MAX_LENGTHS.phone),
        contactAddress: editingStaffModal.contactAddress.trim().slice(0, MAX_LENGTHS.contactAddress),
        age: Math.min(90, Math.max(18, Math.round(Number(editingStaffModal.age) || 30))),
        hireDate: editingStaffModal.hireDate.trim().slice(0, 40),
        telegramChatId: editingStaffModal.telegramChatId.trim().slice(0, MAX_LENGTHS.telegramChatId),
        updatedAt: serverTimestamp(),
      });
    }

    try {
      await batch.commit();
      setEditingStaffModal(null);
      setStatusBanner({
        type: 'ok',
        text:
          editingStaffModal.mode === 'create'
            ? `เพิ่มข้อมูลบุคลากร ${cleanName} เรียบร้อยแล้ว`
            : `อัปเดตข้อมูลบุคลากร ${cleanName} เรียบร้อยแล้ว`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `staff_directory/${cleanUid}`);
    } finally {
      setSavingStaffModal(false);
    }
  };

  const handleDeleteStaff = async (uid: string) => {
    if (uid === currentStaff.uid) return;
    setStatusBanner(null);
    const batch = writeBatch(db);
    batch.delete(doc(db, 'staff_directory', uid));
    batch.delete(doc(db, 'staff_private', uid));
    try {
      await batch.commit();
      setConfirmDeleteStaffUid(null);
      setStatusBanner({ type: 'ok', text: 'ลบข้อมูลบุคลากรออกจากระบบเรียบร้อยแล้ว' });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `staff_directory/${uid}`);
    }
  };

  // --- Handlers: Leave Request Editor ---
  const openEditLeaveModal = async (req: LeaveRequest) => {
    let priv: Partial<LeaveRequestPrivateDetails> = {};
    let hasPrivateDoc = false;
    try {
      const snap = await getDoc(doc(db, 'leave_requests', req.requestId, 'private', 'details'));
      if (snap.exists()) {
        priv = snap.data() as LeaveRequestPrivateDetails;
        hasPrivateDoc = true;
      }
    } catch {
      // Ignore if missing
    }

    setEditingLeaveModal({
      requestId: req.requestId,
      requesterUid: req.requesterUid,
      documentNo: req.documentNo ?? '',
      requesterName: req.requesterName,
      requesterPosition: req.requesterPosition,
      department: req.department,
      leaveType: req.leaveType,
      startDate: req.startDate,
      endDate: req.endDate,
      workingDays: String(req.workingDays),
      fiscalYear: String(req.fiscalYear),
      priorUsedDays: String(req.priorUsedDays),
      substituteName: req.substituteName ?? '',
      status: req.status,
      verifierName: req.verifierName ?? '',
      supervisorName: req.supervisorName ?? '',
      supervisorComment: req.supervisorComment ?? '',
      hasPrivateDoc,
      writtenAt: priv.writtenAt ?? req.department,
      addressedTo: priv.addressedTo ?? 'สาธารณสุขอำเภอดอนพุด',
      reason: priv.reason ?? '',
      contactAddress: priv.contactAddress ?? '',
      contactPhone: priv.contactPhone ?? '',
      overseasCountry: priv.overseasCountry ?? '',
      overseasPurpose: priv.overseasPurpose ?? '',
    });
  };

  const handleSaveLeaveModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLeaveModal) return;
    if (editingLeaveModal.endDate < editingLeaveModal.startDate) {
      setStatusBanner({ type: 'err', text: 'วันที่สิ้นสุดต้องไม่น้อยกว่าวันที่เริ่มลา' });
      return;
    }

    setSavingLeaveModal(true);
    setStatusBanner(null);

    const batch = writeBatch(db);
    batch.update(doc(db, 'leave_requests', editingLeaveModal.requestId), {
      documentNo: editingLeaveModal.documentNo.trim().slice(0, MAX_LENGTHS.documentNo),
      requesterName: editingLeaveModal.requesterName.trim().slice(0, MAX_LENGTHS.fullName),
      requesterPosition: editingLeaveModal.requesterPosition.trim().slice(0, MAX_LENGTHS.position),
      department: editingLeaveModal.department.trim().slice(0, MAX_LENGTHS.department),
      leaveType: editingLeaveModal.leaveType,
      startDate: editingLeaveModal.startDate,
      endDate: editingLeaveModal.endDate,
      workingDays: Math.min(180, Math.max(0.5, Number(editingLeaveModal.workingDays) || 1)),
      fiscalYear: Math.min(2650, Math.max(2560, Math.round(Number(editingLeaveModal.fiscalYear) || 2570))),
      priorUsedDays: Math.min(365, Math.max(0, Number(editingLeaveModal.priorUsedDays) || 0)),
      substituteName: editingLeaveModal.substituteName.trim().slice(0, MAX_LENGTHS.fullName),
      status: editingLeaveModal.status,
      verifierName: editingLeaveModal.verifierName.trim().slice(0, MAX_LENGTHS.fullName),
      supervisorName: editingLeaveModal.supervisorName.trim().slice(0, MAX_LENGTHS.fullName),
      supervisorComment: editingLeaveModal.supervisorComment.trim().slice(0, MAX_LENGTHS.supervisorComment),
      updatedAt: serverTimestamp(),
    });

    const privPayload = {
      requesterUid: editingLeaveModal.requesterUid,
      writtenAt: (editingLeaveModal.writtenAt || editingLeaveModal.department)
        .trim()
        .slice(0, MAX_LENGTHS.writtenAt),
      addressedTo: (editingLeaveModal.addressedTo || 'สาธารณสุขอำเภอดอนพุด')
        .trim()
        .slice(0, MAX_LENGTHS.addressedTo),
      reason: editingLeaveModal.reason.trim().slice(0, MAX_LENGTHS.reason),
      contactAddress: editingLeaveModal.contactAddress.trim().slice(0, MAX_LENGTHS.contactAddress),
      contactPhone: editingLeaveModal.contactPhone.trim().slice(0, MAX_LENGTHS.phone),
      overseasCountry: editingLeaveModal.overseasCountry.trim().slice(0, MAX_LENGTHS.overseasCountry),
      overseasPurpose: editingLeaveModal.overseasPurpose.trim().slice(0, MAX_LENGTHS.overseasPurpose),
      updatedAt: serverTimestamp(),
    };

    const privRef = doc(db, 'leave_requests', editingLeaveModal.requestId, 'private', 'details');
    if (editingLeaveModal.hasPrivateDoc) {
      batch.update(privRef, privPayload);
    } else {
      batch.set(privRef, privPayload);
    }

    batch.set(
      doc(db, 'leave_requests', editingLeaveModal.requestId, 'audit_logs', `log_${Date.now()}`),
      {
        actorUid: currentStaff.uid,
        actorName: currentStaff.fullName,
        action: 'admin_edited',
        note: 'ผู้ดูแลระบบแก้ไขข้อมูลใบลาและรายละเอียด',
        createdAt: serverTimestamp(),
      }
    );

    try {
      await batch.commit();
      setEditingLeaveModal(null);
      setStatusBanner({ type: 'ok', text: 'บันทึกการแก้ไขข้อมูลคำขอการลาเรียบร้อยแล้ว' });
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.UPDATE,
        `leave_requests/${editingLeaveModal.requestId}`
      );
    } finally {
      setSavingLeaveModal(false);
    }
  };

  const handleDeleteLeave = async (requestId: string) => {
    setStatusBanner(null);
    const batch = writeBatch(db);
    batch.delete(doc(db, 'leave_requests', requestId, 'private', 'details'));
    batch.delete(doc(db, 'leave_requests', requestId));
    try {
      await batch.commit();
      setConfirmDeleteLeaveId(null);
      setStatusBanner({ type: 'ok', text: `ลบคำขอการลา ${requestId} เรียบร้อยแล้ว` });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `leave_requests/${requestId}`);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Sub-navigation */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-teal-700 dark:text-teal-400">ศูนย์ควบคุมผู้ดูแลระบบ · สสอ.ดอนพุด</p>
          <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100 mt-0.5">
            ผู้ดูแลระบบ การแก้ไขข้อมูลทั้งหมด และการสำรองข้อมูล
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            กำหนดสิทธิ์ผู้ดูแลระบบ แก้ไขการตั้งค่าหน่วยงาน ปรับปรุงข้อมูลบุคลากร/ใบลา และสำรอง-กู้คืนฐานข้อมูล
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl overflow-x-auto shrink-0">
          {(
            [
              { id: 'settings', label: 'ผู้ดูแล & ตั้งค่าระบบ', icon: Settings },
              { id: 'editor', label: 'แก้ไขบุคลากร & ใบลา', icon: Pencil },
              { id: 'backup', label: 'สำรอง & นำกลับ (.json)', icon: DatabaseBackup },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`min-h-[42px] px-3.5 py-2 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                  subTab === tab.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {statusBanner && (
        <div
          className={`border rounded-xl p-3.5 text-sm flex items-center justify-between gap-3 ${
            statusBanner.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-900 dark:text-emerald-300'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {statusBanner.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{statusBanner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="text-xs opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* SUB-TAB 1: ADMIN RBAC & SYSTEM SETTINGS */}
      {subTab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Admin Privileges Management */}
          <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  จัดการสิทธิ์ผู้ดูแลระบบ (System Admins)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  ผู้ดูแลระบบสามารถแก้ไขข้อมูลทั้งหมด ตั้งค่าหน่วยงาน และสำรองฐานข้อมูลได้
                </p>
              </div>
              <ShieldCheck className="w-5 h-5 text-teal-700 dark:text-teal-400 shrink-0" />
            </div>

            <div className="border border-teal-200 dark:border-teal-800 bg-teal-50/50 dark:bg-teal-950/40 rounded-xl p-3.5 text-xs space-y-1">
              <p className="font-semibold text-teal-900 dark:text-teal-200">ผู้ดูแลระบบหลัก (Bootstrap Admin)</p>
              <p className="text-teal-800 dark:text-teal-300 font-mono-tabular">tibularbell@gmail.com</p>
              <p className="text-teal-700 dark:text-teal-400">
                มีสิทธิ์สูงสุดในการแต่งตั้งหรือเพิกถอนสิทธิ์ผู้ดูแลระบบเพิ่มเติม
              </p>
            </div>

            {isBootstrapAdmin ? (
              <form onSubmit={handleGrantAdmin} className="space-y-3 border-b border-slate-100 dark:border-slate-800 pb-4">
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">เพิ่มผู้ดูแลระบบใหม่</p>
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                    เลือกบุคลากรในทำเนียบ
                  </label>
                  <select
                    value={grantUid}
                    onChange={(e) => setGrantUid(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    <option value="">-- เลือกบุคลากร --</option>
                    {staffList
                      .filter((s) => s.uid !== currentStaff.uid)
                      .map((s) => (
                        <option key={s.uid} value={s.uid}>
                          {s.fullName} ({s.department})
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                    อีเมล Google Account ของผู้รับสิทธิ์
                  </label>
                  <input
                    type="email"
                    required
                    maxLength={160}
                    value={grantEmail}
                    onChange={(e) => setGrantEmail(e.target.value)}
                    placeholder="user@gmail.com"
                    className="w-full min-h-[44px] px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <button
                  type="submit"
                  disabled={grantBusy || !grantUid}
                  className="w-full min-h-[44px] px-4 py-2 bg-slate-900 hover:bg-slate-800 dark:bg-teal-600 dark:hover:bg-teal-500 disabled:opacity-50 text-white text-sm font-medium rounded-xl cursor-pointer"
                >
                  {grantBusy ? 'กำลังบันทึก...' : 'แต่งตั้งเป็นผู้ดูแลระบบ'}
                </button>
              </form>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
                การแต่งตั้งหรือถอนสิทธิ์ผู้ดูแลระบบระดับสูงสุดสงวนสิทธิ์เฉพาะบัญชีหลัก (tibularbell@gmail.com)
              </p>
            )}

            <div className="space-y-2.5">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                รายชื่อผู้ดูแลระบบที่ได้รับแต่งตั้ง
              </p>
              {isBootstrapAdmin ? (
                adminMarkers.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">ยังไม่มีผู้ดูแลระบบที่แต่งตั้งเพิ่มเติม</p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                    {adminMarkers.map((am) => {
                      const matched = staffList.find((s) => s.uid === am.uid);
                      return (
                        <div key={am.uid} className="p-3 flex items-center justify-between gap-3">
                          <div>
                            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                              {matched?.fullName ?? am.uid}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">{am.email}</p>
                          </div>
                          {am.uid !== currentStaff.uid && (
                            <button
                              type="button"
                              disabled={grantBusy}
                              onClick={() => void handleRevokeAdmin(am.uid)}
                              className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-800 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg cursor-pointer"
                            >
                              ถอนสิทธิ์
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                  {staffList
                    .filter((s) => s.role === 'admin')
                    .map((s) => (
                      <div key={s.uid} className="p-3">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{s.fullName}</p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {s.position} · {s.department}
                        </p>
                      </div>
                    ))}
                </div>
              )}
            </div>
          </div>

          {/* System Settings Form */}
          <form
            onSubmit={handleSaveSystemSettings}
            className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5"
          >
            <div className="border-b border-slate-100 dark:border-slate-800 pb-4">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                ตั้งค่าข้อมูลพื้นฐานของระบบและหน่วยสถานบริการ
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                ใช้เป็นค่าเริ่มต้นสำหรับแบบฟอร์มใบลา การคำนวณปีงบประมาณ และรายชื่อ รพ.สต. ในระบบ
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  ชื่อหน่วยงานหลัก
                </label>
                <input
                  type="text"
                  required
                  maxLength={MAX_LENGTHS.officeName}
                  value={officeName}
                  onChange={(e) => setOfficeName(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">จังหวัด</label>
                <input
                  type="text"
                  required
                  maxLength={MAX_LENGTHS.provinceName}
                  value={provinceName}
                  onChange={(e) => setProvinceName(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  คำขึ้นต้นเลขที่หนังสือ
                </label>
                <input
                  type="text"
                  required
                  maxLength={MAX_LENGTHS.documentPrefix}
                  value={defaultDocumentPrefix}
                  onChange={(e) => setDefaultDocumentPrefix(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  เรียนถึงเริ่มต้น (ในแบบใบลา)
                </label>
                <input
                  type="text"
                  required
                  maxLength={MAX_LENGTHS.addressedTo}
                  value={defaultAddressedTo}
                  onChange={(e) => setDefaultAddressedTo(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  ตำแหน่งผู้มีอำนาจอนุญาตเริ่มต้น
                </label>
                <input
                  type="text"
                  required
                  maxLength={MAX_LENGTHS.addressedTo}
                  value={defaultSupervisorTitle}
                  onChange={(e) => setDefaultSupervisorTitle(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    ปีงบประมาณ (พ.ศ.)
                  </label>
                  <input
                    type="number"
                    min={2560}
                    max={2650}
                    value={activeFiscalYear}
                    onChange={(e) => setActiveFiscalYear(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    วันลาพักผ่อน/ปี
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    value={defaultAnnualVacationQuota}
                    onChange={(e) => setDefaultAnnualVacationQuota(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl tabular-nums"
                  />
                </div>
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={autoNotifyOnSubmit}
                onChange={(e) => setAutoNotifyOnSubmit(e.target.checked)}
                className="w-4 h-4 accent-teal-700 dark:accent-teal-500"
              />
              <span>ส่งแจ้งเตือนเข้า Telegram อัตโนมัติทันทีเมื่อบุคลากรยื่นใบลาใหม่</span>
            </label>

            {/* Service Units Editor */}
            <div className="border-t border-slate-100 dark:border-slate-800 pt-4 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  รายชื่อหน่วยสถานบริการในสังกัด ({deptList.length}/30 แห่ง)
                </p>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  maxLength={MAX_LENGTHS.department}
                  value={newDeptName}
                  onChange={(e) => setNewDeptName(e.target.value)}
                  placeholder="เพิ่มหน่วยสถานบริการใหม่ เช่น รพ.สต.บ้านใหม่"
                  className="flex-1 min-h-[44px] px-3.5 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
                <button
                  type="button"
                  onClick={handleAddDepartment}
                  className="min-h-[44px] px-4 py-2 bg-slate-900 hover:bg-slate-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-medium rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>เพิ่มหน่วย</span>
                </button>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl max-h-60 overflow-y-auto">
                {deptList.map((dept, idx) => (
                  <div key={`${dept}_${idx}`} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-sm">
                    <span className="text-slate-800 dark:text-slate-200">{dept}</span>
                    {deptList.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setDeptList(deptList.filter((_, i) => i !== idx))}
                        className="text-xs text-rose-700 dark:text-rose-400 hover:text-rose-800 dark:hover:text-rose-300 px-2 py-1 cursor-pointer"
                      >
                        ลบ
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <button
              type="submit"
              disabled={savingSettings}
              className="w-full min-h-[46px] px-5 py-2.5 bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 disabled:opacity-60 text-white text-sm font-medium rounded-xl cursor-pointer"
            >
              {savingSettings ? 'กำลังบันทึกการตั้งค่า...' : 'บันทึกการตั้งค่าระบบทั้งหมด'}
            </button>
          </form>
        </div>
      )}

      {/* SUB-TAB 2: FULL RECORD EDITOR (STAFF + LEAVE REQUESTS) */}
      {subTab === 'editor' && (
        <div className="space-y-6">
          {/* Staff Full Editor */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="p-5 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  แก้ไขข้อมูลบุคลากรและยอดวันลาทั้งหมด ({staffList.length} คน)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  เพิ่ม แก้ไขชื่อ ตำแหน่ง หน่วยสังกัด บทบาท วันลาสะสม วันลาที่ใช้แล้ว และข้อมูลติดต่อส่วนตัว
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={staffSearch}
                    onChange={(e) => setStaffSearch(e.target.value)}
                    placeholder="ค้นหาบุคลากร..."
                    className="min-h-[42px] pl-9 pr-3 py-1.5 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <button
                  type="button"
                  onClick={openCreateStaffModal}
                  className="min-h-[42px] px-4 py-2 bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-medium rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>เพิ่มบุคลากรใหม่</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4">ชื่อ-นามสกุล / ตำแหน่ง</th>
                    <th className="py-3 px-4">หน่วยงาน</th>
                    <th className="py-3 px-4">บทบาท</th>
                    <th className="py-3 px-4 text-right">สะสม+ปีนี้ / ใช้แล้ว</th>
                    <th className="py-3 px-4 text-center">สถานะ</th>
                    <th className="py-3 px-4 text-right">จัดการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                  {filteredStaff.map((s) => (
                    <tr key={s.uid} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/50">
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900 dark:text-slate-100">{s.fullName}</p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">{s.position}</p>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 dark:text-slate-300">{s.department}</td>
                      <td className="py-3 px-4 text-xs text-slate-700 dark:text-slate-300">{ROLE_LABELS[s.role]}</td>
                      <td className="py-3 px-4 text-right text-xs tabular-nums text-slate-700 dark:text-slate-300">
                        {s.accumulatedVacationDays + s.annualVacationQuota} /{' '}
                        <strong className="text-slate-900 dark:text-slate-100">{s.usedVacationDays}</strong>
                      </td>
                      <td className="py-3 px-4 text-center text-xs">
                        <span className={s.isActive ? 'text-emerald-700 dark:text-emerald-400 font-medium' : 'text-rose-700 dark:text-rose-400 font-medium'}>
                          {s.isActive ? 'ใช้งาน' : 'ระงับ'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void openEditStaffModal(s)}
                            className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>แก้ไข</span>
                          </button>
                          {s.uid !== currentStaff.uid && (
                            confirmDeleteStaffUid === s.uid ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteStaff(s.uid)}
                                  className="min-h-[36px] px-2.5 py-1 text-xs font-medium bg-rose-700 hover:bg-rose-800 text-white rounded-lg cursor-pointer"
                                >
                                  ยืนยันลบ
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteStaffUid(null)}
                                  className="min-h-[36px] px-2 py-1 text-xs text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
                                >
                                  ยกเลิก
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteStaffUid(s.uid)}
                                className="min-h-[36px] px-2.5 py-1.5 text-xs text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-800 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg cursor-pointer"
                                aria-label="ลบบุคลากร"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Leave Requests Full Editor */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="p-5 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  แก้ไขข้อมูลคำขอการลาทั้งหมด ({leaveRequests.length} รายการ)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  แก้ไขวันที่ลา เลขที่หนังสือ สถานะการอนุมัติ ความเห็น หรือลบรายการที่บันทึกผิดพลาด
                </p>
              </div>
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={leaveSearch}
                  onChange={(e) => setLeaveSearch(e.target.value)}
                  placeholder="ค้นหาชื่อผู้ขอลา / เลขที่..."
                  className="min-h-[42px] pl-9 pr-3 py-1.5 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4">เลขที่ / ผู้ขอลา</th>
                    <th className="py-3 px-4">ประเภท</th>
                    <th className="py-3 px-4">ช่วงวันที่</th>
                    <th className="py-3 px-4 text-right">วันทำการ</th>
                    <th className="py-3 px-4">สถานะ</th>
                    <th className="py-3 px-4 text-right">จัดการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                  {filteredLeaves.map((r) => (
                    <tr key={r.requestId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/50">
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900 dark:text-slate-100">{r.requesterName}</p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {r.documentNo || r.requestId} · {r.department}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 dark:text-slate-300">
                        {LEAVE_TYPE_LABELS[r.leaveType]}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 dark:text-slate-300 tabular-nums">
                        {formatThaiDateShort(r.startDate)} – {formatThaiDateShort(r.endDate)}
                      </td>
                      <td className="py-3 px-4 text-right font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {r.workingDays}
                      </td>
                      <td className="py-3 px-4 text-xs font-medium text-slate-700 dark:text-slate-300">
                        {LEAVE_STATUS_LABELS[r.status]}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void openEditLeaveModal(r)}
                            className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>แก้ไขใบลา</span>
                          </button>
                          {confirmDeleteLeaveId === r.requestId ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void handleDeleteLeave(r.requestId)}
                                className="min-h-[36px] px-2.5 py-1 text-xs font-medium bg-rose-700 hover:bg-rose-800 text-white rounded-lg cursor-pointer"
                              >
                                ยืนยันลบ
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteLeaveId(null)}
                                className="min-h-[36px] px-2 py-1 text-xs text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
                              >
                                ยกเลิก
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteLeaveId(r.requestId)}
                              className="min-h-[36px] px-2.5 py-1.5 text-xs text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-800 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg cursor-pointer"
                              aria-label="ลบคำขอการลา"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 3: DATA BACKUP & RESTORE (.JSON) */}
      {subTab === 'backup' && (
        <JsonBackupRestorePanel
          currentStaff={currentStaff}
          staffList={staffList}
          leaveRequests={leaveRequests}
          systemSettings={systemSettings}
          departments={departments}
          backupLogs={backupLogs}
          userEmail={userEmail}
          onStatus={setStatusBanner}
        />
      )}

      {/* MODAL: CREATE / EDIT STAFF */}
      {editingStaffModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 dark:bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveStaffModal}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                {editingStaffModal.mode === 'create'
                  ? 'เพิ่มข้อมูลบุคลากรใหม่'
                  : `แก้ไขข้อมูลบุคลากร: ${editingStaffModal.fullName}`}
              </h3>
              <button
                type="button"
                onClick={() => setEditingStaffModal(null)}
                className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">ชื่อ-นามสกุล</label>
                <input
                  type="text"
                  required
                  maxLength={MAX_LENGTHS.fullName}
                  value={editingStaffModal.fullName}
                  onChange={(e) =>
                    setEditingStaffModal({ ...editingStaffModal, fullName: e.target.value })
                  }
                  className="w-full min-h-[42px] px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">ตำแหน่ง</label>
                <input
                  type="text"
                  required
                  maxLength={MAX_LENGTHS.position}
                  value={editingStaffModal.position}
                  onChange={(e) =>
                    setEditingStaffModal({ ...editingStaffModal, position: e.target.value })
                  }
                  className="w-full min-h-[42px] px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">หน่วยงานสังกัด</label>
                <select
                  value={editingStaffModal.department}
                  onChange={(e) =>
                    setEditingStaffModal({ ...editingStaffModal, department: e.target.value })
                  }
                  className="w-full min-h-[42px] px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  {departments.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                  {!departments.includes(editingStaffModal.department) && (
                    <option value={editingStaffModal.department}>
                      {editingStaffModal.department}
                    </option>
                  )}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">ประเภทบุคลากร</label>
                <select
                  value={editingStaffModal.employmentType}
                  onChange={(e) =>
                    setEditingStaffModal({
                      ...editingStaffModal,
                      employmentType: e.target.value as EmploymentType,
                    })
                  }
                  className="w-full min-h-[42px] px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  {EMPLOYMENT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">บทบาทในระบบ</label>
                <select
                  value={editingStaffModal.role}
                  onChange={(e) =>
                    setEditingStaffModal({
                      ...editingStaffModal,
                      role: e.target.value as StaffRole,
                    })
                  }
                  className="w-full min-h-[42px] px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  {(Object.keys(ROLE_LABELS) as StaffRole[]).map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-end pb-2">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editingStaffModal.isActive}
                    onChange={(e) =>
                      setEditingStaffModal({ ...editingStaffModal, isActive: e.target.checked })
                    }
                    className="w-4 h-4 accent-teal-700 dark:accent-teal-500"
                  />
                  <span>เปิดใช้งานบัญชีบุคลากร (Active)</span>
                </label>
              </div>

              <div className="sm:col-span-2 grid grid-cols-3 sm:grid-cols-6 gap-2.5 border-t border-slate-100 dark:border-slate-800 pt-3">
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">สะสม (วัน)</label>
                  <input
                    type="number"
                    min={0}
                    max={60}
                    step="0.5"
                    value={editingStaffModal.accumulatedVacationDays}
                    onChange={(e) =>
                      setEditingStaffModal({
                        ...editingStaffModal,
                        accumulatedVacationDays: e.target.value,
                      })
                    }
                    className="w-full min-h-[40px] px-2.5 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">สิทธิปีนี้</label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    step="0.5"
                    value={editingStaffModal.annualVacationQuota}
                    onChange={(e) =>
                      setEditingStaffModal({
                        ...editingStaffModal,
                        annualVacationQuota: e.target.value,
                      })
                    }
                    className="w-full min-h-[40px] px-2.5 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">ใช้พักผ่อน</label>
                  <input
                    type="number"
                    min={0}
                    max={90}
                    step="0.5"
                    value={editingStaffModal.usedVacationDays}
                    onChange={(e) =>
                      setEditingStaffModal({
                        ...editingStaffModal,
                        usedVacationDays: e.target.value,
                      })
                    }
                    className="w-full min-h-[40px] px-2.5 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">ใช้ลาป่วย</label>
                  <input
                    type="number"
                    min={0}
                    max={365}
                    step="0.5"
                    value={editingStaffModal.usedSickDays}
                    onChange={(e) =>
                      setEditingStaffModal({ ...editingStaffModal, usedSickDays: e.target.value })
                    }
                    className="w-full min-h-[40px] px-2.5 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">ใช้ลากิจ</label>
                  <input
                    type="number"
                    min={0}
                    max={90}
                    step="0.5"
                    value={editingStaffModal.usedPersonalDays}
                    onChange={(e) =>
                      setEditingStaffModal({
                        ...editingStaffModal,
                        usedPersonalDays: e.target.value,
                      })
                    }
                    className="w-full min-h-[40px] px-2.5 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">ลาอื่นๆ</label>
                  <input
                    type="number"
                    min={0}
                    max={365}
                    step="0.5"
                    value={editingStaffModal.usedOtherDays}
                    onChange={(e) =>
                      setEditingStaffModal({
                        ...editingStaffModal,
                        usedOtherDays: e.target.value,
                      })
                    }
                    className="w-full min-h-[40px] px-2.5 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg tabular-nums"
                  />
                </div>
              </div>

              <div className="sm:col-span-2 border-t border-slate-100 dark:border-slate-800 pt-3">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                  ข้อมูลส่วนบุคคลและการเชื่อมต่อ Telegram (เก็บแยกใน staff_private)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="email"
                    maxLength={160}
                    value={editingStaffModal.email}
                    onChange={(e) =>
                      setEditingStaffModal({ ...editingStaffModal, email: e.target.value })
                    }
                    placeholder="อีเมล (จำเป็นสำหรับการบันทึกข้อมูลส่วนตัว)"
                    className="w-full min-h-[40px] px-3 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 border border-slate-200 dark:border-slate-700 rounded-xl text-xs"
                  />
                  <input
                    type="tel"
                    maxLength={MAX_LENGTHS.phone}
                    value={editingStaffModal.phone}
                    onChange={(e) =>
                      setEditingStaffModal({ ...editingStaffModal, phone: e.target.value })
                    }
                    placeholder="เบอร์โทรศัพท์"
                    className="w-full min-h-[40px] px-3 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 border border-slate-200 dark:border-slate-700 rounded-xl text-xs"
                  />
                  <input
                    type="text"
                    maxLength={MAX_LENGTHS.telegramChatId}
                    value={editingStaffModal.telegramChatId}
                    onChange={(e) =>
                      setEditingStaffModal({
                        ...editingStaffModal,
                        telegramChatId: e.target.value,
                      })
                    }
                    placeholder="Telegram Chat ID"
                    className="w-full min-h-[40px] px-3 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-mono-tabular"
                  />
                  <input
                    type="text"
                    maxLength={40}
                    value={editingStaffModal.hireDate}
                    onChange={(e) =>
                      setEditingStaffModal({ ...editingStaffModal, hireDate: e.target.value })
                    }
                    placeholder="วันที่บรรจุ เช่น 1 ตุลาคม 2562"
                    className="w-full min-h-[40px] px-3 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 border border-slate-200 dark:border-slate-700 rounded-xl text-xs"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2.5 border-t border-slate-100 dark:border-slate-800 pt-4">
              <button
                type="button"
                onClick={() => setEditingStaffModal(null)}
                className="min-h-[42px] px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={savingStaffModal}
                className="min-h-[42px] px-5 py-2 bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 disabled:opacity-60 text-white text-xs font-medium rounded-xl cursor-pointer"
              >
                {savingStaffModal ? 'กำลังบันทึก...' : 'บันทึกข้อมูลบุคลากร'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: EDIT LEAVE REQUEST */}
      {editingLeaveModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 dark:bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveLeaveModal}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                แก้ไขข้อมูลคำขอการลา ({editingLeaveModal.requestId})
              </h3>
              <button
                type="button"
                onClick={() => setEditingLeaveModal(null)}
                className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">เลขที่หนังสือ</label>
                <input
                  type="text"
                  maxLength={MAX_LENGTHS.documentNo}
                  value={editingLeaveModal.documentNo}
                  onChange={(e) =>
                    setEditingLeaveModal({ ...editingLeaveModal, documentNo: e.target.value })
                  }
                  className="w-full min-h-[42px] px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">สถานะคำขอ</label>
                <select
                  value={editingLeaveModal.status}
                  onChange={(e) =>
                    setEditingLeaveModal({
                      ...editingLeaveModal,
                      status: e.target.value as LeaveStatus,
                    })
                  }
                  className="w-full min-h-[42px] px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  {(Object.keys(LEAVE_STATUS_LABELS) as LeaveStatus[]).map((st) => (
                    <option key={st} value={st}>
                      {LEAVE_STATUS_LABELS[st]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">ประเภทการลา</label>
                <select
                  value={editingLeaveModal.leaveType}
                  onChange={(e) =>
                    setEditingLeaveModal({
                      ...editingLeaveModal,
                      leaveType: e.target.value as LeaveType,
                    })
                  }
                  className="w-full min-h-[42px] px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  {(Object.keys(LEAVE_TYPE_LABELS) as LeaveType[]).map((lt) => (
                    <option key={lt} value={lt}>
                      {LEAVE_TYPE_LABELS[lt]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">หน่วยงาน</label>
                <select
                  value={editingLeaveModal.department}
                  onChange={(e) =>
                    setEditingLeaveModal({ ...editingLeaveModal, department: e.target.value })
                  }
                  className="w-full min-h-[42px] px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  {departments.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                  {!departments.includes(editingLeaveModal.department) && (
                    <option value={editingLeaveModal.department}>
                      {editingLeaveModal.department}
                    </option>
                  )}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">วันที่เริ่มลา</label>
                <input
                  type="date"
                  required
                  value={editingLeaveModal.startDate}
                  onChange={(e) =>
                    setEditingLeaveModal({ ...editingLeaveModal, startDate: e.target.value })
                  }
                  className="w-full min-h-[42px] px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">วันที่สิ้นสุด</label>
                <input
                  type="date"
                  required
                  value={editingLeaveModal.endDate}
                  onChange={(e) =>
                    setEditingLeaveModal({ ...editingLeaveModal, endDate: e.target.value })
                  }
                  className="w-full min-h-[42px] px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  จำนวนวันทำการ
                </label>
                <input
                  type="number"
                  step="0.5"
                  min={0.5}
                  max={180}
                  value={editingLeaveModal.workingDays}
                  onChange={(e) =>
                    setEditingLeaveModal({ ...editingLeaveModal, workingDays: e.target.value })
                  }
                  className="w-full min-h-[42px] px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  ปีงบประมาณ (พ.ศ.)
                </label>
                <input
                  type="number"
                  min={2560}
                  max={2650}
                  value={editingLeaveModal.fiscalYear}
                  onChange={(e) =>
                    setEditingLeaveModal({ ...editingLeaveModal, fiscalYear: e.target.value })
                  }
                  className="w-full min-h-[42px] px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  ผู้ปฏิบัติงานแทน
                </label>
                <input
                  type="text"
                  maxLength={MAX_LENGTHS.fullName}
                  value={editingLeaveModal.substituteName}
                  onChange={(e) =>
                    setEditingLeaveModal({ ...editingLeaveModal, substituteName: e.target.value })
                  }
                  className="w-full min-h-[42px] px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  ความเห็นผู้บังคับบัญชา
                </label>
                <input
                  type="text"
                  maxLength={MAX_LENGTHS.supervisorComment}
                  value={editingLeaveModal.supervisorComment}
                  onChange={(e) =>
                    setEditingLeaveModal({
                      ...editingLeaveModal,
                      supervisorComment: e.target.value,
                    })
                  }
                  className="w-full min-h-[42px] px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">เหตุผลการลา</label>
                <input
                  type="text"
                  maxLength={MAX_LENGTHS.reason}
                  value={editingLeaveModal.reason}
                  onChange={(e) =>
                    setEditingLeaveModal({ ...editingLeaveModal, reason: e.target.value })
                  }
                  className="w-full min-h-[42px] px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2.5 border-t border-slate-100 dark:border-slate-800 pt-4">
              <button
                type="button"
                onClick={() => setEditingLeaveModal(null)}
                className="min-h-[42px] px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={savingLeaveModal}
                className="min-h-[42px] px-5 py-2 bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 disabled:opacity-60 text-white text-xs font-medium rounded-xl cursor-pointer"
              >
                {savingLeaveModal ? 'กำลังบันทึก...' : 'บันทึกการแก้ไขคำขอการลา'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
