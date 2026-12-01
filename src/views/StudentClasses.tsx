'use client';

import { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import { BookOpen, Loader2, CalendarCheck, User } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { useUser } from '../context/UserContext';
import { api } from '../services/api';

// day_of_week is stored Monday=0 … Sunday=6 (see AdminClasses DAYS).
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

type MyClass = {
  id: string;
  title: string;
  programName: string;
  teacherName: string;
  sessions: { dayOfWeek: number; startTime: string; endTime: string }[];
};

export default function StudentClasses() {
  const { t } = useLanguage();
  const { user } = useUser();
  const [classes, setClasses] = useState<MyClass[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    setLoading(true);
    api.classes.getForStudent(user.id)
      .then(setClasses)
      .catch(() => setClasses([]))
      .finally(() => setLoading(false));
  }, [user]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="space-y-6"
    >
      <div>
        <h1 className="font-display text-3xl font-medium tracking-tight mb-1">{t('nav.my_classes')}</h1>
        <p className="text-white/50 text-sm">{t('student_classes.desc')}</p>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20 text-white/30">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
      ) : classes.length === 0 ? (
        <div className="flex flex-col items-center py-20 text-white/20">
          <BookOpen className="w-12 h-12 mb-4" />
          <p className="text-base">{t('student_classes.empty')}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {classes.map((cls, i) => (
            <motion.div
              key={cls.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.05 }}
              className="glass-card rounded-2xl p-5 text-left flex flex-col gap-4"
            >
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#fc0ce4]/20 to-[#949ce4]/20 border border-[#fc0ce4]/20 flex items-center justify-center shrink-0">
                <BookOpen className="w-5 h-5 text-[#fc0ce4]" />
              </div>

              <div className="flex-1">
                <h3 className="font-display font-medium text-base text-white/90 leading-snug mb-1">
                  {cls.title}
                </h3>
                <span className="text-xs px-2 py-0.5 rounded-full bg-white/5 text-white/40 border border-white/10">
                  {cls.programName}
                </span>
              </div>

              <div className="flex flex-col gap-2 pt-3 border-t border-white/5">
                {cls.teacherName && (
                  <span className="flex items-center gap-1.5 text-xs text-white/50">
                    <User className="w-3.5 h-3.5" />
                    {cls.teacherName}
                  </span>
                )}
                {cls.sessions.map((s, j) => (
                  <span key={j} className="flex items-center gap-1.5 text-xs text-white/50">
                    <CalendarCheck className="w-3.5 h-3.5" />
                    {DAYS[s.dayOfWeek]} {String(s.startTime).slice(0, 5)}–{String(s.endTime).slice(0, 5)}
                  </span>
                ))}
              </div>
            </motion.div>
          ))}
        </div>
      )}
    </motion.div>
  );
}
