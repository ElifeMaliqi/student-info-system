export type Role = 'admin' | 'teacher' | 'student' | 'superadmin';

export interface User {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
  avatar?: string;
  mustChangePassword?: boolean;
  systemRole?: SystemRole;
}

export interface Student {
  id: string;
  name: string;
  email: string;
  program: string;
  status: 'Active' | 'Pending' | 'Suspended' | 'Graduated';
  date: string;
  avatar?: string;
  phone?: string;
  parentPhone?: string;
  gender?: string;
}

export interface Teacher {
  id: string;
  name: string;
  email: string;
  department: string;
  avatar?: string;
}

/** One class in a teacher's attendance breakdown. */
export interface TeacherClassAttendance {
  id: string;
  title: string;
  /** Present + late over all marks in this class; null when none recorded. */
  attendanceRate: number | null;
}

/** One row of the admin Teachers page. */
export interface TeacherOverview {
  id: string;
  name: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  avatar: string;
  classCount: number;
  /** Distinct students with an active enrollment in any of the teacher's classes. */
  studentCount: number;
  /** Scheduled hours per week across all of the teacher's class sessions. */
  weeklyHours: number;
  /** Present + late over all marks in the teacher's classes; null when none recorded. */
  attendanceRate: number | null;
  /** Per-class rates behind attendanceRate, ordered by class title. */
  classes: TeacherClassAttendance[];
}

export interface Invoice {
  id: string;
  invoiceId?: string;
  enrollmentId: string;
  studentId: string;
  studentName?: string;
  classId: string;
  className?: string;
  teacherName?: string;
  title: string;
  month: number;
  year: number;
  dueDate: string;
  amount: number;
  discountPercent: number;
  status: 'paid' | 'partial' | 'not_paid' | 'overdue';
  isManual?: boolean;
  /** Student's age (from date of birth, else the stored age); null if unknown. */
  studentAge?: number | null;
  /** When the status was last changed; null if never changed since creation. */
  statusChangedAt?: string | null;
  /** Who last changed the status, as "E. Maliqi"; null = automatic (System) or never changed. */
  statusChangedBy?: string | null;
}

export interface InvoiceSettings {
  id: string;
  defaultAmount: number;
  titleTemplate: string;
  discountPercent: number;
  dueDay: number;
  /** Monthly price per age range; students without an age use defaultAmount. */
  agePrices: { minAge: number | null; maxAge: number | null; amount: number }[];
  /** Joining on or before this day of the month gets that month invoiced; later joins start next month. */
  enrollmentCutoffDay: number;
  /** Auto-generated invoices for a month are only issued between these days of that month. */
  issueStartDay: number;
  issueEndDay: number;
}

export interface StudentInvoiceOverride {
  id: string;
  studentId: string;
  customAmount?: number;
  customDiscountPercent?: number;
  customDueDay?: number;
  customTitleTemplate?: string;
}

export interface SettingsStudent {
  studentId: string;
  studentName: string;
  program: string;
  classes: string[];
  currentAmount: number;
  currentDiscount: number;
  hasOverride: boolean;
  overrideAmount?: number;
  overrideDiscountPercent?: number;
  overrideDueDay?: number;
  overrideTitleTemplate?: string;
}

export interface DashboardStats {
  label: string;
  value: string;
  trend: string;
  icon: any;
  color: string;
}

export interface Announcement {
  id: string;
  title: string;
  content: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  audience: 'all' | 'students' | 'teachers' | 'admins' | 'program_specific' | 'class_specific';
  program?: string;
  programId?: string;
  classId?: string;
  className?: string;
  author: string;
  authorRole?: string;
  date: string;
  createdAt?: string;
  startDate?: string;
  endDate?: string;
}

export interface AdminNote {
  id: string;
  authorId: string;
  author: string;
  area: string;
  action: string;
  note: string;
  isPrivate: boolean;
  date: string;
  createdAt: string;
  recordType: string | null;
  recordIds: string[];
}

export interface AttendanceRecord {
  id: string;
  studentId: string;
  studentName?: string;
  date: string;
  status: 'present' | 'absent' | 'late' | 'excused';
  checkIn?: string;
  checkOut?: string;
  notes?: string;
}

export interface Grade {
  id: string;
  studentId: string;
  studentName?: string;
  subject: string;
  assignment: string;
  grade: number;
  maxGrade: number;
  letterGrade?: string;
  date: string;
  feedback?: string;
}

export interface Program {
  id: string;
  name: string;
  description?: string;
  duration: number;
  price: number;
  capacity: number;
  enrolled: number;
  color?: string;
}

export interface RegistrationApplication {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  passwordHash?: string;
  role: 'teacher' | 'student';
  program?: string;
  location?: string;
  parentFirstName?: string;
  phone?: string;
  secondaryPhone?: string;
  age?: number | null;
  dateOfBirth?: string | null;
  address?: string;
  city?: string;
  country?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  specialization?: string;
  qualifications?: string;
  experienceYears?: number;
  idDocumentUrl?: string;
  status: 'pending' | 'approved' | 'rejected';
  notes?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  createdAt?: string;
  isArchived?: boolean;
}

export interface CalendarParticipant {
  id: string;
  event_id: string;
  user_id: string;
  rsvp_status?: 'attending' | 'pending' | 'declined';
  profile?: {
    firstName: string;
    lastName: string;
    email: string;
    avatar?: string;
    role?: string;
  };
}

export interface CalendarEvent {
  id: string;
  title: string;
  description?: string;
  start_time: string;
  end_time: string;
  all_day: boolean;
  color: string;
  event_type: 'meeting' | 'class' | 'personal' | 'holiday';
  created_by: string;
  /** Populated for class events — the UUID of the class in the classes table */
  class_id?: string;
  creator_profile?: {
    firstName: string;
    lastName: string;
    email: string;
    avatar?: string;
  };
  participants?: CalendarParticipant[];
}

export interface ClassSession {
  id: string;
  class_id: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
}

export interface Class {
  id: string;
  program_id: string;
  title: string;
  code?: string;
  teacher_id: string;
  meetLink?: string;
  teacher?: {
    firstName: string;
    lastName: string;
    email: string;
    avatar?: string;
  };
  sessions?: ClassSession[];
  enrollmentCount?: number;
  created_at?: string;
  updated_at?: string;
}

export interface ClassEnrollment {
  id: string;
  class_id: string;
  student_id: string;
  enrolled_at: string;
  status: 'active' | 'dropped' | 'completed';
  student?: {
    firstName: string;
    lastName: string;
    email: string;
    avatar?: string;
  };
}

export interface GradeTable {
  id: string;
  name: string;
  classId: string;
  className: string;
  teacherId: string;
  teacherName: string;
  degree: string;
  createdAt: string;
  entries: GradeTableEntry[];
}

export interface GradeTableEntry {
  id: string;
  gradeTableId: string;
  studentId: string;
  studentName: string;
  avatar: string;
  className: string;
  totalPoints: number | null;
  passed: boolean | null;
  gradedAt: string | null;
  note: string | null;
  attendanceRate: number | null;
  previousFailedExams: number;
}

// Roles and Permissions System
export interface SystemRole {
  id: string;
  name: string;
  description?: string;
  isSystemRole: boolean;
  createdAt: string;
  updatedAt: string;
  permissions?: RolePermission[];
}

export interface RolePermission {
  id: string;
  roleId: string;
  module: string;
  actions: string[];
  createdAt: string;
  updatedAt: string;
}

export interface RoleModule {
  module: string;
  actions: string[];
}

export interface UserWithRole {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
  roleId?: string;
  systemRole?: SystemRole;
  isArchived: boolean;
  mustChangePassword: boolean;
  createdAt: string;
  updatedAt: string;
}

/** A class occurrence on a specific calendar date, used in the admin day modal. */
export interface AdminDayClass {
  classId: string;
  sessionId: string | null;
  className: string;
  programId: string;
  programName: string;
  teacherName: string;
  teacherId: string;
  /** HH:MM */
  startTime: string;
  /** HH:MM */
  endTime: string;
  /** YYYY-MM-DD — the day requested */
  originalDate: string;
  /** True when this occurrence was moved FROM another date to this date */
  isRescheduled: boolean;
  /** Present when isRescheduled = true */
  rescheduleId?: string;
}

/** One admin/superadmin action in the activity log (Settings > Logs). */
export interface ActivityLog {
  id: string;
  userName: string;
  userRole: string;
  activity: 'add' | 'edit' | 'delete';
  area: string;
  description: string;
  createdAt: string;
}
