'use client';

import { useState, useEffect, useMemo } from 'react';
import { SortIcon } from '../components/SortHeader';
import { motion, AnimatePresence } from 'motion/react';
import {
  Calendar as CalendarIcon, CheckCircle2, XCircle, Clock, AlertTriangle,
  Search, Download, X, Loader2, Upload, FileSpreadsheet,
  GraduationCap,
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { useUser, useModulePermissions } from '../context/UserContext';
import { api } from '../services/api';
import type { CalendarEvent } from '../types';
import { ClassAttendanceModal } from '../components/ClassAttendanceModal';
import { UnmatchedStudentsModal, type UnmatchedStudent } from '../components/UnmatchedStudentsModal';
import { exportCsv } from '../utils/csv';
import { NoteField, EMPTY_NOTE, saveNote, useRecordNotes, RecordNotesButton, type NoteValue } from '../components/NoteField';

const MONTH_KEYS = ['jan','feb','mar','apr','may_s','jun','jul','aug','sep','oct','nov','dec'] as const;

type AttendanceSession = {
  classId: string;
  className: string;
  teacherName: string;
  date: string;
  present: number;
  absent: number;
  late: number;
  records: { studentId: string; studentName: string; avatar: string; status: 'present' | 'absent' | 'late' }[];
};

type SortCol = 'date' | 'rate' | 'present' | 'late' | 'absent';

export default function Attendance() {
  const { t } = useLanguage();
  const { user } = useUser();
  const { isOverridden: permOverridden, canUpdate } = useModulePermissions('attendance');

  const [sessions, setSessions]           = useState<AttendanceSession[]>([]);
  const [loading, setLoading]             = useState(true);
  const [todayCounts, setTodayCounts]     = useState({ present: 0, absent: 0, late: 0 });
  const [classAttEvent, setClassAttEvent] = useState<CalendarEvent | null>(null);

  // Filters
  const [search, setSearch]           = useState('');
  const [filterDate, setFilterDate]   = useState('');
  const [filterMonth, setFilterMonth] = useState('');
  const [filterYear, setFilterYear]   = useState('');
  const [filterClass, setFilterClass] = useState('');

  // Sorting
  const [sortBy, setSortBy]   = useState<SortCol>('date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  // Excel import
  const canImport = ['admin', 'superadmin', 'teacher'].includes(user?.role ?? '') && (!permOverridden || canUpdate);
  const [showImport, setShowImport]       = useState(false);
  const [impClasses, setImpClasses]       = useState<{ id: string; title: string; teacher_id: string | null }[]>([]);
  const [impClassId, setImpClassId]       = useState('');
  const [impYear, setImpYear]             = useState(new Date().getFullYear());
  const [impFile, setImpFile]             = useState<File | null>(null);
  const [importing, setImporting]         = useState(false);
  const [importError, setImportError]     = useState('');
  const [importResult, setImportResult]   = useState<Awaited<ReturnType<typeof api.classAttendance.importFromExcel>> | null>(null);
  const [unmatched, setUnmatched]         = useState<UnmatchedStudent[] | null>(null);
  const [importIgnore, setImportIgnore]   = useState<Set<string>>(new Set());
  const isPrivileged = user?.role === 'admin' || user?.role === 'superadmin';
  const notesFor = useRecordNotes(['attendance_import'], isPrivileged);
  const [note, setNote]                   = useState<NoteValue>(EMPTY_NOTE);

  function reloadSessions() {
    setLoading(true);
    api.classAttendance.getAllAttendanceSessions()
      .then(setSessions)
      .catch(() => {})
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    reloadSessions();
    api.classAttendance.getTodayCounts().then(setTodayCounts).catch(() => {});
  }, []);

  function openImport() {
    setImportError('');
    setImportResult(null);
    setImpFile(null);
    setImpClassId('');
    setUnmatched(null);
    setImportIgnore(new Set());
    setNote(EMPTY_NOTE);
    setShowImport(true);
    api.classes.getAll()
      .then(list => {
        const mapped = list.map(c => ({ id: c.id, title: c.title, teacher_id: c.teacher_id }));
        setImpClasses(user?.role === 'teacher' ? mapped.filter(c => c.teacher_id === user.id) : mapped);
      })
      .catch(() => setImpClasses([]));
  }

  async function runImport(ignore: Set<string> = importIgnore) {
    if (!impFile) return;
    setImporting(true);
    setImportError('');
    setImportResult(null);
    try {
      const res = await api.classAttendance.importFromExcel(impClassId, impYear, impFile);
      const className = impClasses.find(c => c.id === impClassId)?.title || '';
      await saveNote('academics', `Attendance imported – ${className} ${impYear}${res.monthsDetected.length ? ` (${res.monthsDetected.join(', ')})` : ''}`, note, { type: 'attendance_import', id: impClassId });
      setNote(EMPTY_NOTE);
      setImportResult(res);
      reloadSessions();
      const pending = res.studentsUnmatched.filter(u => !ignore.has(u.name.toLowerCase()));
      setUnmatched(pending.length > 0 ? pending : null);
    } catch (e) {
      setImportError(e instanceof Error ? e.message : 'Import failed');
    } finally {
      setImporting(false);
    }
  }

  function handleUnmatchedReimport(dismissed: string[]) {
    const nextIgnore = new Set([...importIgnore, ...dismissed.map(n => n.toLowerCase())]);
    setImportIgnore(nextIgnore);
    setUnmatched(null);
    void runImport(nextIgnore);
  }

  const overallTotal = sessions.reduce((sum, s) => sum + s.present + s.absent + s.late, 0);
  const overallAttended = sessions.reduce((sum, s) => sum + s.present + s.late, 0);
  const overallPct   = overallTotal > 0
    ? Math.round((overallAttended / overallTotal) * 100)
    : 0;

  const yearOptions = useMemo(() => {
    const years = new Set(sessions.map(s => s.date.slice(0, 4)));
    return Array.from(years).sort((a: string, b: string) => b.localeCompare(a));
  }, [sessions]);

  const classOptions = useMemo(() => {
    return [...new Set(sessions.map(s => s.className))].sort();
  }, [sessions]);

  const filtered = useMemo(() => {
    let result = sessions;

    if (search.trim()) {
      const q = search.toLowerCase();
      result = result.filter(s =>
        s.className.toLowerCase().includes(q) ||
        s.teacherName.toLowerCase().includes(q)
      );
    }

    if (filterClass) result = result.filter(s => s.className === filterClass);

    if (filterDate) {
      result = result.filter(s => s.date === filterDate);
    } else {
      if (filterMonth) result = result.filter(s => s.date.slice(5, 7) === filterMonth.padStart(2, '0'));
      if (filterYear)  result = result.filter(s => s.date.slice(0, 4) === filterYear);
    }

    return [...result].sort((a, b) => {
      const dir = sortDir === 'asc' ? 1 : -1;
      if (sortBy === 'date')    return dir * a.date.localeCompare(b.date);
      if (sortBy === 'present') return dir * (a.present - b.present);
      if (sortBy === 'late')    return dir * (a.late - b.late);
      if (sortBy === 'absent')  return dir * (a.absent - b.absent);
      const ta = a.present + a.absent + a.late;
      const tb = b.present + b.absent + b.late;
      const ra = ta > 0 ? (a.present + a.late) / ta : 0;
      const rb = tb > 0 ? (b.present + b.late) / tb : 0;
      return dir * (ra - rb);
    });
  }, [sessions, search, filterDate, filterMonth, filterYear, sortBy, sortDir]);

  function toggleSort(col: SortCol) {
    if (sortBy === col) setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    else { setSortBy(col); setSortDir('desc'); }
  }

  const lowParticipationSessions = useMemo(() =>
    sessions.filter(s => {
      const total = s.present + s.absent + s.late;
      return total > 0 && ((s.present + s.late) / total) < 0.4;
    }),
  [sessions]);

  function openModal(s: AttendanceSession) {
    setClassAttEvent({
      id:         `class-${s.classId}-admin-${s.date}`,
      title:      s.className,
      event_type: 'class',
      class_id:   s.classId,
      start_time: `${s.date}T09:00:00`,
      end_time:   `${s.date}T10:00:00`,
      all_day:    false,
      color:      '#10b981',
      created_by: '',
    });
  }

  function SortBtn({ col, label }: { col: SortCol; label: string }) {
    const active = sortBy === col;
    return (
      <button
        onClick={() => toggleSort(col)}
        className={`flex items-center gap-1 transition-colors ${active ? 'text-[#fc0ce4]' : 'hover:text-white'}`}
      >
        {label}
        <SortIcon active={active} dir={sortDir} />
      </button>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="space-y-6"
    >
      {/* Header */}
      <div>
        <h1 className="font-display text-3xl font-medium tracking-tight mb-1">{t('attendance.title')}</h1>
        <p className="text-white/50 text-sm">{t('attendance.desc')}</p>
      </div>

      {/* Low participation alert */}
      <AnimatePresence>
        {!loading && lowParticipationSessions.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="flex items-start gap-3 px-4 py-3.5 rounded-2xl bg-red-500/10 border border-red-500/25"
          >
            <AlertTriangle className="w-4 h-4 text-red-400 mt-0.5 shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-red-300">{t('attendance.low_alert')}</p>
              <p className="text-xs text-red-400/70 mt-0.5">
                {lowParticipationSessions.length} class session{lowParticipationSessions.length !== 1 ? 's' : ''}{' '}
                ha{lowParticipationSessions.length !== 1 ? 've' : 's'} a participation rate below 40%:{' '}
                {lowParticipationSessions.slice(0, 3).map((s, i) => (
                  <span key={`${s.classId}-${s.date}`}>
                    {i > 0 && ', '}
                    <span className="font-medium text-red-300">{s.className}</span>
                    {' '}({new Date(`${s.date}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })})
                  </span>
                ))}
                {lowParticipationSessions.length > 3 && (
                  <span className="text-red-400/50"> +{lowParticipationSessions.length - 3} more</span>
                )}
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Stat cards — today's counts */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="glass-card p-5 rounded-2xl flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-emerald-500/10 flex items-center justify-center border border-emerald-500/20">
            <CheckCircle2 className="w-6 h-6 text-emerald-400" />
          </div>
          <div>
            <div className="text-2xl font-display font-medium tracking-tight mb-0.5">
              {overallTotal > 0 ? `${overallPct}%` : '—'}
            </div>
            <div className="text-[11px] font-medium text-white/40 uppercase tracking-wider">{t('attendance.overall')}</div>
          </div>
        </div>
        <div className="glass-card p-5 rounded-2xl flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-amber-500/10 flex items-center justify-center border border-amber-500/20">
            <Clock className="w-6 h-6 text-amber-400" />
          </div>
          <div>
            <div className="text-2xl font-display font-medium tracking-tight mb-0.5">{todayCounts.late}</div>
            <div className="text-[11px] font-medium text-white/40 uppercase tracking-wider">{t('attendance.late_today')}</div>
          </div>
        </div>
        <div className="glass-card p-5 rounded-2xl flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-red-500/10 flex items-center justify-center border border-red-500/20">
            <AlertTriangle className="w-6 h-6 text-red-400" />
          </div>
          <div>
            <div className="text-2xl font-display font-medium tracking-tight mb-0.5">{todayCounts.absent}</div>
            <div className="text-[11px] font-medium text-white/40 uppercase tracking-wider">{t('attendance.low_participation')}</div>
          </div>
        </div>
      </div>

      {/* â”€â”€ Attendance Overview â”€â”€ */}
      <div className="glass-card rounded-3xl p-6 overflow-hidden flex flex-col">
        <div className="flex items-center justify-between mb-5 shrink-0">
          <h2 className="font-display text-lg font-medium">{t('attendance.overview')}</h2>
          <div className="flex items-center gap-2">
          <RecordNotesButton
            notes={notesFor('attendance_import', '*')}
            className="px-4 py-2 rounded-xl border border-[#949ce4]/30 text-sm font-medium text-[#949ce4] hover:bg-[#949ce4]/10 transition-colors flex items-center gap-2"
          />
          {canImport && (
            <button
              onClick={openImport}
              className="px-4 py-2 rounded-xl border border-white/10 text-sm font-medium hover:bg-white/5 transition-colors flex items-center gap-2"
            >
              <Upload className="w-4 h-4" />
              Import Excel
            </button>
          )}
          <button
            onClick={() => {
              if (filtered.length === 0) return;
              exportCsv({
                filename: 'attendance',
                headers: ['Date', 'Class', 'Teacher', 'Rate %', 'Present', 'Late', 'Absent'],
                rows: filtered.map(s => {
                  const total = s.present + s.absent + s.late;
                  const pct = total > 0 ? Math.round(((s.present + s.late) / total) * 100) : 0;
                  return [s.date, s.className, s.teacherName, pct, s.present, s.late, s.absent];
                }),
              });
            }}
            disabled={filtered.length === 0}
            className="px-4 py-2 rounded-xl border border-white/10 text-sm font-medium hover:bg-white/5 transition-colors flex items-center gap-2 disabled:opacity-30"
          >
            <Download className="w-4 h-4" />
            {t('attendance.export')}
          </button>
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap gap-3 mb-5 shrink-0">
          {/* Search */}
          <div className="relative flex-1 min-w-[180px] group">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-white/30 group-focus-within:text-[#fc0ce4] transition-colors" />
            <input
              type="text"
              placeholder={t('attendance.search_placeholder')}
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="w-full bg-white/5 border border-white/5 rounded-xl py-2.5 pl-10 pr-4 text-sm text-white placeholder:text-white/30 focus:outline-none focus:border-[#fc0ce4]/40 focus:bg-[#fc0ce4]/5 transition-all"
            />
          </div>

          {/* Specific date */}
          <div className="flex items-center gap-2 bg-white/5 border border-white/10 rounded-xl px-3 py-2">
            <CalendarIcon className="w-4 h-4 text-[#fc0ce4] shrink-0" />
            <input
              type="date"
              value={filterDate}
              onChange={e => { setFilterDate(e.target.value); setFilterMonth(''); setFilterYear(''); }}
              className="bg-transparent border-none text-sm text-white focus:outline-none focus:ring-0 [&::-webkit-calendar-picker-indicator]:filter [&::-webkit-calendar-picker-indicator]:invert"
            />
            {filterDate && (
              <button onClick={() => setFilterDate('')} className="text-white/30 hover:text-white transition-colors ml-1">
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Month */}
          <div>
            <select
              value={filterMonth}
              onChange={e => { setFilterMonth(e.target.value); setFilterDate(''); }}
              className="glass-select select-auto"
            >
              <option value="">{t('attendance.all_months')}</option>
              {MONTH_KEYS.map((mk, i) => (
                <option key={mk} value={String(i + 1)}>{t(`months.${mk}`)}</option>
              ))}
            </select>
          </div>

          {/* Year */}
          <div>
            <select
              value={filterYear}
              onChange={e => { setFilterYear(e.target.value); setFilterDate(''); }}
              className="glass-select select-auto"
            >
              <option value="">{t('attendance.all_years')}</option>
              {yearOptions.map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>

          {/* Class */}
          <div>
            <select
              value={filterClass}
              onChange={e => setFilterClass(e.target.value)}
              className="glass-select select-auto"
            >
              <option value="">{t('attendance.all_classes')}</option>
              {classOptions.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
        </div>

        {/* Active filter chips */}
        {(filterDate || filterMonth || filterYear || filterClass) && (
          <div className="flex items-center gap-2 mb-4 shrink-0 flex-wrap">
            <span className="text-xs text-white/40">{t('attendance.filtering_by')}</span>
            {filterDate && (
              <span className="text-xs px-2 py-0.5 rounded-full bg-[#fc0ce4]/10 text-[#fc0ce4] border border-[#fc0ce4]/20">
                {new Date(`${filterDate}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
              </span>
            )}
            {filterMonth && !filterDate && (
              <span className="text-xs px-2 py-0.5 rounded-full bg-[#fc0ce4]/10 text-[#fc0ce4] border border-[#fc0ce4]/20">
                {t(`months.${MONTH_KEYS[parseInt(filterMonth) - 1]}`)}
              </span>
            )}
            {filterYear && !filterDate && (
              <span className="text-xs px-2 py-0.5 rounded-full bg-[#fc0ce4]/10 text-[#fc0ce4] border border-[#fc0ce4]/20">
                {filterYear}
              </span>
            )}
            {filterClass && (
              <span className="text-xs px-2 py-0.5 rounded-full bg-[#fc0ce4]/10 text-[#fc0ce4] border border-[#fc0ce4]/20">
                {filterClass}
              </span>
            )}
            <button
              onClick={() => { setFilterDate(''); setFilterMonth(''); setFilterYear(''); setFilterClass(''); }}
              className="text-xs text-white/30 hover:text-white transition-colors"
            >
              {t('common.clear_all')}
            </button>
          </div>
        )}

        {/* Table */}
        <div className="overflow-x-auto pb-4 custom-scrollbar flex-1 -mx-6 px-6">
          {loading ? (
            <div className="flex items-center justify-center py-16 text-white/30">
              <Loader2 className="w-6 h-6 animate-spin" />
            </div>
          ) : (
            <table className="w-full text-left border-collapse min-w-[780px]">
              <thead>
                <tr className="border-b border-white/5 text-[11px] uppercase tracking-widest text-white/30">
                  <th className="pb-3 pl-4 font-medium w-44"><SortBtn col="date" label={t('attendance.col_date')} /></th>
                  <th className="pb-3 px-4 font-medium">{t('attendance.col_class')}</th>
                  <th className="pb-3 px-4 font-medium"><SortBtn col="rate" label={t('attendance.col_rate')} /></th>
                  <th className="pb-3 px-4 font-medium"><SortBtn col="present" label={t('attendance.col_present')} /></th>
                  <th className="pb-3 px-4 font-medium"><SortBtn col="late" label={t('attendance.col_late')} /></th>
                  <th className="pb-3 px-4 font-medium"><SortBtn col="absent" label={t('attendance.col_absent')} /></th>
                </tr>
              </thead>
              <tbody className="text-sm">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-16 text-center">
                      <GraduationCap className="w-10 h-10 text-white/10 mx-auto mb-3" />
                      <p className="text-white/30 text-sm">{t('attendance.no_records')}</p>
                    </td>
                  </tr>
                ) : (
                  filtered.map((s, i) => {
                    const total    = s.present + s.absent + s.late;
                    const pct      = total > 0 ? Math.round(((s.present + s.late) / total) * 100) : 0;
                    const dateObj  = new Date(`${s.date}T12:00:00`);
                    const barColor = pct >= 75 ? 'bg-emerald-400' : pct >= 50 ? 'bg-amber-400' : 'bg-red-400';
                    const txtColor = pct >= 75 ? 'text-emerald-400' : pct >= 50 ? 'text-amber-400' : 'text-red-400';
                    return (
                      <tr
                        key={`${s.classId}-${s.date}-${i}`}
                        onClick={(!permOverridden || canUpdate) ? () => openModal(s) : undefined}
                        className={`border-b border-white/5 hover:bg-white/[0.02] transition-colors group ${(!permOverridden || canUpdate) ? 'cursor-pointer' : ''}`}
                      >
                        <td className="py-3.5 pl-4">
                          <div className="font-medium text-white/90 text-sm">
                            {dateObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                          </div>
                          <div className="text-[11px] text-white/30 mt-0.5">
                            {dateObj.toLocaleDateString('en-US', { weekday: 'long' })}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-2.5">
                            <div className="w-7 h-7 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center shrink-0">
                              <GraduationCap className="w-3.5 h-3.5 text-emerald-400" />
                            </div>
                            <div>
                              <div className="font-medium text-white/90 group-hover:text-white transition-colors">{s.className}</div>
                              <div className="text-[11px] text-white/40">{s.teacherName}</div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-2">
                            <div className="w-20 h-1.5 bg-white/10 rounded-full overflow-hidden">
                              <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
                            </div>
                            <span className={`text-xs font-semibold ${txtColor}`}>
                              {total > 0 ? `${pct}%` : '—'}
                            </span>
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-2 py-1">
                            <CheckCircle2 className="w-3 h-3" />{s.present}
                          </span>
                        </td>
                        <td className="py-3.5 px-4">
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-lg px-2 py-1">
                            <Clock className="w-3 h-3" />{s.late}
                          </span>
                        </td>
                        <td className="py-3.5 px-4">
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg px-2 py-1">
                            <XCircle className="w-3 h-3" />{s.absent}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          )}
        </div>

        {/* Row count footer */}
        {!loading && filtered.length > 0 && (
          <div className="pt-4 border-t border-white/5 mt-auto shrink-0">
            <p className="text-xs text-white/30">
              Showing <span className="text-white/60 font-medium">{filtered.length}</span> session{filtered.length !== 1 ? 's' : ''}
              {filtered.length !== sessions.length && (
                <> of <span className="text-white/60 font-medium">{sessions.length}</span> total</>
              )}
            </p>
          </div>
        )}
      </div>

      {/* Class Attendance Modal */}
      <AnimatePresence>
        {classAttEvent && user && (
          <ClassAttendanceModal
            event={classAttEvent}
            viewerRole="admin"
            viewerUserId={user.id}
            onClose={() => setClassAttEvent(null)}
          />
        )}
      </AnimatePresence>

      {/* Excel Import Modal */}
      <AnimatePresence>
        {showImport && (
          <>
            <motion.div
              key="imp-backdrop"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              onClick={() => !importing && setShowImport(false)}
              className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50"
            />
            <motion.div
              key="imp-modal"
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ type: 'spring', damping: 28, stiffness: 340 }}
              className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none"
            >
              <div
                onClick={e => e.stopPropagation()}
                className="w-full max-w-md bg-[#0f0f0f] border border-white/10 rounded-2xl shadow-2xl overflow-hidden pointer-events-auto"
              >
                <div className="flex items-start justify-between px-6 pt-5 pb-4 border-b border-white/5">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center">
                      <FileSpreadsheet className="w-4.5 h-4.5 text-emerald-400" />
                    </div>
                    <div>
                      <h2 className="text-base font-bold text-white leading-tight">Import Attendance</h2>
                      <p className="text-[11px] text-white/40">Green cell = present · blank = absent</p>
                    </div>
                  </div>
                  <button
                    onClick={() => !importing && setShowImport(false)}
                    className="p-1.5 hover:bg-white/10 rounded-lg text-white/40 hover:text-white transition-all"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="px-6 py-5 space-y-4">
                  {/* Class */}
                  <div>
                    <label className="block text-[11px] font-semibold text-white/40 uppercase tracking-widest mb-1.5">Class <span className="text-white/25 normal-case tracking-normal">(optional)</span></label>
                    <select
                      value={impClassId}
                      onChange={e => setImpClassId(e.target.value)}
                      className="glass-select w-full pl-3 py-2.5 rounded-xl text-sm"
                    >
                      <option value="">No class (shows as N/A)</option>
                      {impClasses.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
                    </select>
                  </div>

                  {/* Year */}
                  <div>
                    <label className="block text-[11px] font-semibold text-white/40 uppercase tracking-widest mb-1.5">Start year</label>
                    <input
                      type="number"
                      value={impYear}
                      onChange={e => setImpYear(parseInt(e.target.value, 10))}
                      className="w-full bg-white/5 border border-white/10 rounded-xl py-2.5 px-3 text-sm text-white focus:outline-none focus:border-[#fc0ce4]/40"
                    />
                    <p className="text-[11px] text-white/30 mt-1">The calendar year the sheet starts in; rolls to the next year when months wrap (Dec → Jan).</p>
                  </div>

                  {/* File */}
                  <div>
                    <label className="block text-[11px] font-semibold text-white/40 uppercase tracking-widest mb-1.5">Spreadsheet (.xlsx)</label>
                    <input
                      type="file"
                      accept=".xlsx"
                      onChange={e => setImpFile(e.target.files?.[0] ?? null)}
                      className="w-full text-sm text-white/70 file:mr-3 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-sm file:font-medium file:bg-white/10 file:text-white hover:file:bg-white/15 file:cursor-pointer"
                    />
                  </div>

                  {isPrivileged && <NoteField value={note} onChange={setNote} />}

                  {importError && (
                    <div className="flex items-start gap-2 text-red-400 text-xs px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/20">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{importError}</span>
                    </div>
                  )}

                  {importResult && (
                    <div className="text-xs px-3 py-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 space-y-1">
                      <p className="font-semibold text-emerald-400">Import complete</p>
                      <p>{importResult.recordsWritten} record{importResult.recordsWritten !== 1 ? 's' : ''} written across {importResult.monthsDetected.length} month{importResult.monthsDetected.length !== 1 ? 's' : ''} · {importResult.studentsMatched} student{importResult.studentsMatched !== 1 ? 's' : ''} matched{importResult.studentsEnrolled > 0 ? ` · ${importResult.studentsEnrolled} enrolled` : ''}.</p>
                      {importResult.studentsUnmatched.length > 0 && (
                        <p className="text-amber-400">{importResult.studentsUnmatched.length} not found in the platform.</p>
                      )}
                      {importResult.warnings.map((w, i) => <p key={i} className="text-amber-400">{w}</p>)}
                    </div>
                  )}
                </div>

                <div className="px-6 py-4 border-t border-white/5 flex justify-end gap-2">
                  <button
                    onClick={() => setShowImport(false)}
                    disabled={importing}
                    className="px-4 py-2 rounded-xl border border-white/10 text-sm font-medium hover:bg-white/5 transition-colors disabled:opacity-40"
                  >
                    {importResult ? 'Close' : 'Cancel'}
                  </button>
                  <button
                    onClick={() => runImport()}
                    disabled={importing || !impFile}
                    className="px-4 py-2 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-sm font-medium hover:bg-emerald-500/30 transition-colors flex items-center gap-2 disabled:opacity-40"
                  >
                    {importing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                    {importing ? 'Importing…' : 'Import'}
                  </button>
                </div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Students-not-found modal */}
      <AnimatePresence>
        {unmatched && (
          <UnmatchedStudentsModal
            students={unmatched}
            context="attendance"
            classId={impClassId}
            onClose={() => setUnmatched(null)}
            onReimport={handleUnmatchedReimport}
          />
        )}
      </AnimatePresence>
    </motion.div>
  );
}
