'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { AlertCircle, Calendar, Lock, StickyNote, X } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { api } from '../services/api';
import type { AdminNote } from '../types';

export interface NoteValue {
  text: string;
  isPrivate: boolean;
}

export const EMPTY_NOTE: NoteValue = { text: '', isPrivate: false };

/** The record(s) a note was written about, so it can be shown next to them. */
export interface NoteRecord {
  type: string;
  id: string | null | undefined | (string | null | undefined)[];
}

const NOTES_CHANGED = 'admin-notes-changed';

/**
 * Called after every admin action that already succeeded: records it in the
 * activity log (Settings > Logs, superadmins) and saves the optional admin note.
 * Empty notes are skipped. A failed log or note save never undoes or blocks the
 * action itself. `record` links the note to the record it is about.
 */
export async function saveNote(area: string, action: string, note: NoteValue | null | undefined, record?: NoteRecord | null) {
  try {
    await api.logs.create(area, action);
  } catch (err) {
    console.error('Failed to log activity:', err);
  }
  if (!note || !note.text.trim()) return;
  try {
    const ids = record ? (Array.isArray(record.id) ? record.id : [record.id]).filter((v): v is string => !!v) : [];
    await api.notes.create(area, action, note, record && ids.length ? { type: record.type, ids } : null);
    window.dispatchEvent(new Event(NOTES_CHANGED));
  } catch (err) {
    console.error('Failed to save note:', err);
  }
}

/**
 * Loads the notes linked to records of the given types (admins/superadmins only)
 * and reloads whenever a new note is saved. Returns a lookup by type + id;
 * id '*' returns every note of that type.
 */
export function useRecordNotes(types: string[], enabled = true): (type: string, id: string | null | undefined) => AdminNote[] {
  const [byRecord, setByRecord] = useState<Map<string, AdminNote[]>>(new Map());
  const typesKey = types.join(',');

  useEffect(() => {
    if (!enabled || !typesKey) return;
    let cancelled = false;
    const load = () => {
      api.notes.getAll(false, typesKey.split(','))
        .then(list => {
          if (cancelled) return;
          const map = new Map<string, AdminNote[]>();
          for (const n of list) {
            if (!n.recordType) continue;
            const allKey = `${n.recordType}:*`;
            map.set(allKey, [...(map.get(allKey) || []), n]);
            for (const id of n.recordIds) {
              const key = `${n.recordType}:${id}`;
              map.set(key, [...(map.get(key) || []), n]);
            }
          }
          setByRecord(map);
        })
        .catch(err => console.error('Failed to load notes:', err));
    };
    load();
    window.addEventListener(NOTES_CHANGED, load);
    return () => { cancelled = true; window.removeEventListener(NOTES_CHANGED, load); };
  }, [typesKey, enabled]);

  return useCallback(
    (type: string, id: string | null | undefined) => (id ? byRecord.get(`${type}:${id}`) || [] : []),
    [byRecord],
  );
}

/** "Notes (n)" button shown next to a record that has notes; opens them in a popup. Renders nothing without notes. */
export function RecordNotesButton({ notes, className }: { notes: AdminNote[]; className?: string }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  if (notes.length === 0) return null;

  return (
    <>
      <button
        type="button"
        onClick={e => { e.stopPropagation(); setOpen(true); }}
        className={`${className || 'inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs border border-[#949ce4]/25 text-[#949ce4] hover:bg-[#949ce4]/10 transition-colors'} whitespace-nowrap`}
        title={t('notes.view')}
      >
        <StickyNote className="w-3.5 h-3.5" />
        {t('notes.view')} ({notes.length})
      </button>
      {typeof document !== 'undefined' && createPortal(
        <div onClick={e => e.stopPropagation()}>
          <AnimatePresence>
            {open && (
              <>
                <motion.div key="notes-bg" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setOpen(false)} className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[70]" />
                <motion.div key="notes-modal" initial={{ opacity: 0, scale: 0.96, y: 12 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96, y: 12 }} transition={{ type: 'spring', damping: 28, stiffness: 340 }} className="fixed inset-0 z-[70] flex items-center justify-center p-4 pointer-events-none">
                  <div className="w-full max-w-md max-h-[80vh] flex flex-col bg-[#0f0f0f] border border-white/10 rounded-2xl shadow-2xl pointer-events-auto text-left">
                    <div className="px-5 py-4 border-b border-white/8 flex items-center justify-between">
                      <h2 className="text-sm font-bold text-white flex items-center gap-2">
                        <StickyNote className="w-4 h-4 text-[#949ce4]" />
                        {t('notes.view')}
                      </h2>
                      <button type="button" onClick={() => setOpen(false)} className="p-1.5 rounded-lg text-white/40 hover:text-white hover:bg-white/10 transition-colors" title={t('notes.close')}>
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="px-5 py-4 space-y-3 overflow-y-auto">
                      {notes.map(n => (
                        <div key={n.id} className="rounded-xl border border-white/8 bg-white/[0.03] p-3.5 space-y-1.5">
                          <p className="text-xs font-semibold text-white/80">{n.action}</p>
                          <p className="text-sm text-white/55 leading-relaxed whitespace-pre-wrap">{n.note}</p>
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-white/30">
                            <span className="font-medium text-white/50">{n.author}</span>
                            <span className="flex items-center gap-1"><Calendar className="w-3 h-3" />{n.date}</span>
                            {n.isPrivate && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-semibold uppercase tracking-wider bg-white/5 border-white/10 text-white/50">
                                <Lock className="w-3 h-3" />{t('notes.private_badge')}
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </motion.div>
              </>
            )}
          </AnimatePresence>
        </div>,
        document.body,
      )}
    </>
  );
}

/** Collapsed "+ Add note" link that opens a textarea and the private checkbox. */
export function NoteField({ value, onChange }: { value: NoteValue; onChange: (v: NoteValue) => void }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(!!value.text);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-xs font-medium text-[#fc0ce4] hover:text-[#fc0ce4]/80 transition-colors"
      >
        {t('notes.add')}
      </button>
    );
  }

  return (
    <div className="space-y-2 text-left">
      <div className="flex items-center justify-between">
        <label className="text-[11px] font-semibold text-white/50 uppercase tracking-widest">{t('notes.label')}</label>
        <button
          type="button"
          onClick={() => { onChange(EMPTY_NOTE); setOpen(false); }}
          className="text-[11px] text-white/40 hover:text-white/70 transition-colors"
        >
          {t('notes.remove')}
        </button>
      </div>
      <textarea
        rows={3}
        placeholder={t('notes.placeholder')}
        value={value.text}
        onChange={e => onChange({ ...value, text: e.target.value })}
        className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white placeholder:text-white/20 focus:outline-none focus:border-[#fc0ce4]/40 focus:bg-[#fc0ce4]/5 transition-all resize-none"
      />
      <label className="flex items-center gap-2 cursor-pointer">
        <input
          type="checkbox"
          checked={value.isPrivate}
          onChange={e => onChange({ ...value, isPrivate: e.target.checked })}
          className="w-4 h-4 rounded border-white/20 bg-white/5 text-[#fc0ce4] focus:ring-[#fc0ce4]/30 focus:ring-offset-0 cursor-pointer accent-[#fc0ce4]"
        />
        <span className="text-xs text-white/60">{t('notes.private')}</span>
      </label>
    </div>
  );
}

interface ConfirmOptions {
  title: string;
  message: React.ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  /** false hides the note box (e.g. when deleting a note itself). */
  withNote?: boolean;
}

/**
 * Styled replacement for window.confirm() with the optional note box.
 * `const note = await ask({...}); if (!note) return;` — resolves to the note
 * (possibly empty) when confirmed, or null when cancelled.
 */
export function useConfirm(): [React.ReactNode, (opts: ConfirmOptions) => Promise<NoteValue | null>] {
  const { t } = useLanguage();
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  const [note, setNote] = useState<NoteValue>(EMPTY_NOTE);
  const resolver = useRef<((v: NoteValue | null) => void) | null>(null);

  const ask = (o: ConfirmOptions) => new Promise<NoteValue | null>(resolve => {
    resolver.current = resolve;
    setNote(EMPTY_NOTE);
    setOpts(o);
  });

  const close = (result: NoteValue | null) => {
    resolver.current?.(result);
    resolver.current = null;
    setOpts(null);
  };

  const danger = opts?.danger ?? true;

  const element = (
    <AnimatePresence>
      {opts && (
        <>
          <motion.div key="confirm-bg" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => close(null)} className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[70]" />
          <motion.div key="confirm-modal" initial={{ opacity: 0, scale: 0.96, y: 12 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96, y: 12 }} transition={{ type: 'spring', damping: 28, stiffness: 340 }} className="fixed inset-0 z-[70] flex items-center justify-center p-4 pointer-events-none">
            <div className="w-full max-w-sm bg-[#0f0f0f] border border-white/10 rounded-2xl shadow-2xl pointer-events-auto" onClick={e => e.stopPropagation()}>
              <div className="px-5 py-5 text-center space-y-3">
                <div className={`mx-auto w-12 h-12 rounded-xl flex items-center justify-center border ${danger ? 'bg-red-500/10 border-red-500/20' : 'bg-[#fc0ce4]/10 border-[#fc0ce4]/20'}`}>
                  <AlertCircle className={`w-6 h-6 ${danger ? 'text-red-400' : 'text-[#fc0ce4]'}`} />
                </div>
                <h2 className="text-sm font-bold text-white">{opts.title}</h2>
                <div className="text-[13px] text-white/50">{opts.message}</div>
                {opts.withNote !== false && <NoteField value={note} onChange={setNote} />}
              </div>
              <div className="px-5 py-4 border-t border-white/8 flex gap-3">
                <button onClick={() => close(null)} className="flex-1 px-4 py-2.5 rounded-xl border border-white/10 text-sm font-medium hover:bg-white/5 transition-colors">{t('common.cancel')}</button>
                <button
                  onClick={() => close(note)}
                  className={danger
                    ? 'flex-1 bg-red-500/20 border border-red-500/30 text-red-400 px-4 py-2.5 rounded-xl text-sm font-semibold hover:bg-red-500/30 transition-all'
                    : 'flex-1 bg-gradient-to-r from-[#fc0ce4] to-[#949ce4] text-white px-4 py-2.5 rounded-xl text-sm font-semibold hover:opacity-90 transition-all'}
                >
                  {opts.confirmLabel || t('notes.confirm')}
                </button>
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );

  return [element, ask];
}
