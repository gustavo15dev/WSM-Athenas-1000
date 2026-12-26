import React, { useState, useMemo, useEffect } from 'react';
import {
  TrendingUp,
  Target,
  Clock,
  ClipboardCheck,
  Download,
  CheckCircle2,
  Dna,
  BarChart3,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { MockSubmission, MockExam } from '../types';
import { supabase } from '../supabase';

interface StudentProgressProps {
  userEmail: string;
  userName: string;
  userTurma?: string;
  submissions?: MockSubmission[];
  mockExams?: MockExam[];
  openTimeSeconds?: number;
  activeTimeSeconds?: number;
}

const BAR_COLORS = [
  '#55e6b5',
  '#7af0c8',
  '#3ec99c',
  '#2eb086',
  '#83c5d5',
  '#64d8b5',
];

const parseTelemetry = (raw: any): Record<string, any> | null => {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return typeof parsed === 'object' && parsed !== null ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
};

const getSubmissionTimestamp = (sub: any): number => {
  const tel = parseTelemetry(sub?.telemetry);
  const raw = sub?.submitted_at || sub?.created_at || sub?.updated_at || tel?.started_at;
  if (!raw) return 0;
  const ms = new Date(raw).getTime();
  return Number.isNaN(ms) ? 0 : ms;
};

const getSubmissionDurationMinutes = (sub: any): number => {
  const tel = parseTelemetry(sub?.telemetry);
  const telSec = Number(tel?.totalTimeSeconds) || Number(sub?.time_spent) || 0;
  if (telSec > 0) {
    return Math.max(1, Math.min(Math.round(telSec / 60), 180));
  }
  if (sub?.submitted_at && sub?.created_at) {
    const diffMs = new Date(sub.submitted_at).getTime() - new Date(sub.created_at).getTime();
    if (diffMs > 0) {
      return Math.max(1, Math.min(Math.round(diffMs / 60000), 180));
    }
  }
  return 0;
};

const formatDateKey = (date: Date): string => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const getHourBucketIndex = (hour: number): number => {
  if (hour >= 5 && hour < 8) return 0; // 06h
  if (hour >= 8 && hour < 11) return 1; // 09h
  if (hour >= 11 && hour < 14) return 2; // 12h
  if (hour >= 14 && hour < 17) return 3; // 15h
  if (hour >= 17 && hour < 20) return 4; // 18h
  if (hour >= 20 && hour < 23) return 5; // 21h
  return 6; // 00h (23h-04h)
};

const BUCKET_LABELS = ['06h', '09h', '12h', '15h', '18h', '21h', '00h'];
const BUCKET_PERIOD_NAMES = [
  'de manhã cedo',
  'de manhã',
  'perto do meio-dia',
  'à tarde',
  'no fim da tarde',
  'à noite',
  'de madrugada',
];

const CustomChartTooltip = ({ active, payload, label, unit = '' }: any) => {
  if (active && payload && payload.length) {
    const data = payload[0].payload;
    return (
      <div className="p-3 bg-[#1d2723] border border-[#27322d] rounded-xl shadow-2xl text-xs font-sans space-y-1 z-50">
        <p className="font-semibold text-neutral-100">{data.fullTitle || label}</p>
        <p className="text-[11px] text-[#55e6b5] font-mono">Biologia</p>
        {data.date && <p className="text-[10px] text-neutral-400 font-mono">{data.date}</p>}
        <p className="text-[#55e6b5] font-bold font-mono pt-1 border-t border-[#27322d]">
          {payload[0].name || 'Nota'}: {Number(payload[0].value).toFixed(1).replace('.', ',')}{unit}
        </p>
      </div>
    );
  }
  return null;
};

export default function StudentProgress({
  userEmail,
  userName,
  userTurma = '',
  submissions = [],
  mockExams = [],
  openTimeSeconds,
  activeTimeSeconds,
}: StudentProgressProps) {
  const cleanEmail = (userEmail || '').toLowerCase().trim();

  const [period, setPeriod] = useState<'30' | '90' | 'all'>('all');
  const [chartRange, setChartRange] = useState<'6' | '10' | 'all'>('10');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [isIntegrityOpen, setIsIntegrityOpen] = useState(false);

  const [dbSubmissions, setDbSubmissions] = useState<MockSubmission[]>([]);
  const [dbMockExams, setDbMockExams] = useState<MockExam[]>([]);

  const [dbAnalyticsTimes, setDbAnalyticsTimes] = useState<{ open: number; active: number }>({
    open: 0,
    active: 0,
  });

  const [notebookStats, setNotebookStats] = useState({
    count: 0,
    pagesCount: 0,
    stampedCount: 0,
    pendingReview: 0,
  });

  const [chatMessageTimestamps, setChatMessageTimestamps] = useState<number[]>([]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((current) => (current === msg ? null : current));
    }, 2800);
  };

  // Load real account data from Supabase (notebooks, reviews, chat messages, time analytics)
  useEffect(() => {
    let isMounted = true;

    async function loadAccountStats() {
      if (!cleanEmail) return;

      // 0. Always fetch real mock submissions & mock exams directly from Supabase
      // so data is never stale or missing when switching tabs or after finishing an exam
      try {
        const [{ data: fetchedSubs }, { data: fetchedExams }] = await Promise.all([
          supabase
            .from('wsm_mock_submissions')
            .select('*')
            .ilike('student_email', cleanEmail)
            .order('submitted_at', { ascending: false }),
          supabase
            .from('wsm_mock_exams')
            .select('id, title, subject, class_name, deadline, description, teacher_name, teacher_email, created_at')
            .order('created_at', { ascending: false }),
        ]);

        if (isMounted) {
          if (Array.isArray(fetchedSubs)) {
            setDbSubmissions(
              fetchedSubs.map((sub: any) => ({
                ...sub,
                telemetry: parseTelemetry(sub.telemetry),
              }))
            );
          }
          if (Array.isArray(fetchedExams)) {
            setDbMockExams(fetchedExams as MockExam[]);
          }
        }
      } catch {
        // fallback to props if request fails
      }

      // 1. Saved notebooks & teacher stamps
      try {
        const { data: dbNotebooks } = await supabase
          .from('wsm_saved_notebooks')
          .select('id, student_email, title, pages, status, last_stamp')
          .ilike('student_email', cleanEmail)
          .limit(30);

        let nList = dbNotebooks || [];
        if (nList.length === 0) {
          const rawLocal = localStorage.getItem(`athenas_notebook_bio_${cleanEmail}`);
          if (rawLocal) {
            try {
              const parsed = JSON.parse(rawLocal);
              if (parsed) nList = [parsed];
            } catch {
              // ignore invalid localStorage data
            }
          }
        }

        let totalPages = 0;
        let stamped = 0;
        let pending = 0;

        nList.forEach((nb: any) => {
          if (Array.isArray(nb.pages)) totalPages += nb.pages.length;
          if (nb.last_stamp || nb.status === 'reviewed') stamped += 1;
          if (nb.status === 'pending_review') pending += 1;
        });

        try {
          const { data: dbReviews } = await supabase
            .from('notebook_reviews')
            .select('id, stamp_type')
            .ilike('student_email', cleanEmail)
            .limit(50);
          if (dbReviews && dbReviews.length > 0) {
            stamped = Math.max(stamped, dbReviews.length);
          }
        } catch {
          // ignore if table unavailable
        }

        if (isMounted) {
          setNotebookStats({
            count: nList.length,
            pagesCount: totalPages,
            stampedCount: stamped,
            pendingReview: pending,
          });
        }
      } catch {
        // ignore
      }

      // 2. Real platform time analytics from DB
      try {
        const { data: analytics } = await supabase
          .from('wsm_student_analytics')
          .select('hourly_distribution')
          .ilike('student_email', cleanEmail)
          .maybeSingle();

        const dist = analytics?.hourly_distribution;
        if (isMounted && dist && typeof dist === 'object') {
          setDbAnalyticsTimes({
            open: Number(dist.tempo_plataforma_aberta_s) || 0,
            active: Number(dist.tempo_ativo_mexendo_s) || 0,
          });
        }
      } catch {
        // ignore
      }

      // 3. Real Athenas AI chat messages timestamps (Supabase first, localStorage fallback)
      try {
        let timestamps: number[] = [];
        const { data: sessions } = await supabase
          .from('wsm_chat_sessions')
          .select('id')
          .ilike('user_email', cleanEmail);

        if (sessions && sessions.length > 0) {
          const sessionIds = sessions.map((s: any) => s.id);
          const { data: msgData } = await supabase
            .from('wsm_chat_messages')
            .select('created_at')
            .eq('role', 'user')
            .in('session_id', sessionIds);

          if (msgData && msgData.length > 0) {
            timestamps = msgData
              .map((m: any) => (m.created_at ? new Date(m.created_at).getTime() : NaN))
              .filter((t: number) => !Number.isNaN(t));
          }
        }

        if (timestamps.length === 0) {
          const rawChat = localStorage.getItem(`athenas_chat_history_${cleanEmail}`);
          if (rawChat) {
            try {
              const parsed = JSON.parse(rawChat);
              if (Array.isArray(parsed)) {
                timestamps = parsed
                  .filter((m: any) => m.sender === 'user' || m.role === 'user')
                  .map((m: any) => {
                    const dt = m.timestamp || m.created_at;
                    return dt ? new Date(dt).getTime() : NaN;
                  })
                  .filter((t: number) => !Number.isNaN(t));
              }
            } catch {
              // ignore
            }
          }
        }

        if (isMounted) {
          setChatMessageTimestamps(timestamps);
        }
      } catch {
        // ignore
      }
    }

    loadAccountStats();
    return () => {
      isMounted = false;
    };
  }, [cleanEmail]);

  // 1. Real Tracked Platform Time (no fake fallback!)
  const localOpenSec = cleanEmail
    ? parseInt(localStorage.getItem(`wsm_time_open_${cleanEmail}`) || '0', 10) || 0
    : 0;
  const localActiveSec = cleanEmail
    ? parseInt(localStorage.getItem(`wsm_time_active_${cleanEmail}`) || '0', 10) || 0
    : 0;

  const currentOpenSeconds = Math.max(openTimeSeconds ?? 0, dbAnalyticsTimes.open, localOpenSec);
  const currentActiveSeconds = Math.max(
    activeTimeSeconds ?? 0,
    dbAnalyticsTimes.active,
    localActiveSec
  );

  const formatDurationReal = (totalSec: number) => {
    if (totalSec <= 0) return '0 min';
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    if (hrs > 0) return `${hrs}h ${mins}min`;
    if (mins > 0) return `${mins} min`;
    return `${totalSec}s`;
  };

  const engagementRatio =
    currentOpenSeconds > 0
      ? Math.min(100, Math.round((currentActiveSeconds / currentOpenSeconds) * 100))
      : 0;

  // Merge props with fresh DB records so real completed simulados always appear
  const effectiveSubmissions = useMemo(() => {
    const map = new Map<string, any>();
    (submissions || []).forEach((s: any, idx: number) => {
      const key = s?.id || `prop-${s?.mock_exam_id || idx}-${s?.submitted_at || ''}`;
      map.set(key, s);
    });
    (dbSubmissions || []).forEach((s: any, idx: number) => {
      const key = s?.id || `db-${s?.mock_exam_id || idx}-${s?.submitted_at || ''}`;
      map.set(key, s); // DB record wins if same id
    });
    return Array.from(map.values());
  }, [submissions, dbSubmissions]);

  const effectiveMockExams = useMemo(() => {
    const map = new Map<string, MockExam>();
    (mockExams || []).forEach((m: any) => {
      if (m?.id) map.set(m.id, m);
    });
    (dbMockExams || []).forEach((m: any) => {
      if (m?.id) map.set(m.id, m);
    });
    return Array.from(map.values());
  }, [mockExams, dbMockExams]);

  // 2. All completed real submissions for this student
  const allCompletedSubmissions = useMemo(() => {
    return effectiveSubmissions
      .filter((sub) => {
        const subEmail = (sub.student_email || '').toLowerCase().trim();
        const matchEmail = !subEmail || subEmail === cleanEmail;
        const tel = parseTelemetry(sub.telemetry);
        const isFinished = tel?.is_unfinished !== true;
        return matchEmail && isFinished;
      })
      .sort((a, b) => getSubmissionTimestamp(a) - getSubmissionTimestamp(b));
  }, [effectiveSubmissions, cleanEmail]);

  // 3. Period-filtered submissions
  const { filteredSubmissions, previousPeriodSubmissions } = useMemo(() => {
    if (period === 'all') {
      return { filteredSubmissions: allCompletedSubmissions, previousPeriodSubmissions: [] };
    }

    const nowMs = Date.now();
    const daysMs = (period === '30' ? 30 : 90) * 24 * 60 * 60 * 1000;
    const cutoff = nowMs - daysMs;
    const prevCutoff = cutoff - daysMs;

    const current = allCompletedSubmissions.filter((sub) => {
      const ts = getSubmissionTimestamp(sub);
      return ts >= cutoff;
    });
    const previous = allCompletedSubmissions.filter((sub) => {
      const ts = getSubmissionTimestamp(sub);
      return ts >= prevCutoff && ts < cutoff;
    });

    return { filteredSubmissions: current, previousPeriodSubmissions: previous };
  }, [allCompletedSubmissions, period]);

  const hasSubmissions = filteredSubmissions.length > 0;

  // 4. Real Score & Question Metrics
  const averageScore = useMemo(() => {
    if (!hasSubmissions) return 0;
    const sum = filteredSubmissions.reduce((acc, curr) => acc + (Number(curr.score) || 0), 0);
    return Math.round((sum / filteredSubmissions.length) * 10) / 10;
  }, [filteredSubmissions, hasSubmissions]);

  const previousAverageDelta = useMemo(() => {
    if (period === 'all' || !hasSubmissions || previousPeriodSubmissions.length === 0) return null;
    const prevSum = previousPeriodSubmissions.reduce(
      (acc, curr) => acc + (Number(curr.score) || 0),
      0
    );
    const prevAvg = prevSum / previousPeriodSubmissions.length;
    return Math.round((averageScore - prevAvg) * 10) / 10;
  }, [period, hasSubmissions, previousPeriodSubmissions, averageScore]);

  const questionMetrics = useMemo(() => {
    let totalQuestions = 0;
    let totalCorrect = 0;

    filteredSubmissions.forEach((sub) => {
      totalQuestions += Number(sub.total_questions) || 0;
      totalCorrect += Number(sub.correct_count) || 0;
    });

    const accuracyRate =
      totalQuestions > 0 ? Math.round((totalCorrect / totalQuestions) * 100) : 0;
    return { totalQuestions, totalCorrect, accuracyRate };
  }, [filteredSubmissions]);

  // 5. Biology Breakdown (real completed simulados — NO fake multi-subject data!)
  const biologyBreakdown = useMemo(() => {
    if (!hasSubmissions) return [];

    return [...filteredSubmissions]
      .reverse()
      .slice(0, 6)
      .map((sub, idx) => {
        const matchExam = effectiveMockExams.find((m) => m.id === sub.mock_exam_id);
        const title = sub.mock_exam_title || matchExam?.title || `Simulado de Biologia #${idx + 1}`;
        const questions = Number(sub.total_questions) || 0;
        const correct = Number(sub.correct_count) || 0;
        const score = Number(sub.score) || 0;
        const accuracy =
          questions > 0
            ? Math.min(100, Math.max(0, Math.round((correct / questions) * 100)))
            : Math.min(100, Math.max(0, Math.round(score * 10)));

        return {
          id: sub.id || `${sub.mock_exam_id || 'sim'}-${idx}`,
          label: title,
          accuracy,
          score,
          correct,
          questions,
        };
      });
  }, [filteredSubmissions, hasSubmissions, effectiveMockExams]);

  // 6. Score Evolution Chart Data (strictly real submissions)
  const scoreEvolutionData = useMemo(() => {
    if (!hasSubmissions) return [];

    const sliceCount =
      chartRange === '6' ? 6 : chartRange === '10' ? 10 : filteredSubmissions.length;
    const targetSlice = filteredSubmissions.slice(-sliceCount);

    return targetSlice.map((sub: any, idx: number) => {
      const matchExam = effectiveMockExams.find((m) => m.id === sub.mock_exam_id);
      const title = sub.mock_exam_title || matchExam?.title || `Simulado #${idx + 1}`;
      const ts = getSubmissionTimestamp(sub);
      const dtStr = ts
        ? new Date(ts)
            .toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })
            .replace('.', '')
        : `P${idx + 1}`;
      return {
        name: dtStr,
        nota: Number(sub.score) || 0,
        fullTitle: title,
        date: dtStr,
      };
    });
  }, [filteredSubmissions, hasSubmissions, effectiveMockExams, chartRange]);

  // 7. Real 4-Week Heatmap (from submissions, chat messages & today's active time)
  const heatmapGrid = useMemo(() => {
    const countByDate: Record<string, number> = {};

    allCompletedSubmissions.forEach((sub) => {
      const ts = getSubmissionTimestamp(sub);
      if (ts > 0) {
        const key = formatDateKey(new Date(ts));
        countByDate[key] = (countByDate[key] || 0) + 2; // simulado weighs 2 units
      }
    });

    chatMessageTimestamps.forEach((ts) => {
      const key = formatDateKey(new Date(ts));
      countByDate[key] = (countByDate[key] || 0) + 1;
    });

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayKey = formatDateKey(today);
    if (currentActiveSeconds >= 60) {
      const bonus = Math.max(1, Math.min(4, Math.floor(currentActiveSeconds / 900)));
      countByDate[todayKey] = Math.max(countByDate[todayKey] || 0, bonus);
    }

    // Build 4 complete weeks aligned Sun..Sat ending on the current week's Saturday
    const endOfThisWeek = new Date(today);
    endOfThisWeek.setDate(today.getDate() + (6 - today.getDay()));

    const weeks: { date: string; label: string; level: number; raw: number; isFuture: boolean }[][] =
      [];
    for (let w = 3; w >= 0; w--) {
      const row: { date: string; label: string; level: number; raw: number; isFuture: boolean }[] =
        [];
      for (let d = 0; d < 7; d++) {
        const cellDate = new Date(endOfThisWeek);
        cellDate.setDate(endOfThisWeek.getDate() - w * 7 - (6 - d));
        const key = formatDateKey(cellDate);
        const isFuture = cellDate.getTime() > today.getTime();
        const raw = isFuture ? 0 : countByDate[key] || 0;
        const level = raw === 0 ? 0 : raw === 1 ? 1 : raw <= 3 ? 2 : raw <= 6 ? 3 : 4;
        row.push({
          date: key,
          label: cellDate.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }),
          level,
          raw,
          isFuture,
        });
      }
      weeks.push(row);
    }

    return weeks;
  }, [allCompletedSubmissions, chatMessageTimestamps, currentActiveSeconds]);

  // 8. Real Weekly Study Bars (Seg a Dom of the current week)
  const weeklyStats = useMemo(() => {
    const today = new Date();
    const dayOfWeek = today.getDay(); // 0=Sun..6=Sat
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;

    const monday = new Date(today);
    monday.setHours(0, 0, 0, 0);
    monday.setDate(today.getDate() + diffToMonday);

    const prevMonday = new Date(monday);
    prevMonday.setDate(monday.getDate() - 7);

    const weekDayLabels = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
    const minutesThisWeek = [0, 0, 0, 0, 0, 0, 0];
    let prevWeekMinutes = 0;

    const addMinutes = (ts: number, mins: number) => {
      if (ts <= 0 || mins <= 0) return;
      const dt = new Date(ts);
      const dayIdx = (dt.getDay() + 6) % 7; // 0=Mon..6=Sun
      if (dt.getTime() >= monday.getTime() && dt.getTime() < monday.getTime() + 7 * 86400000) {
        minutesThisWeek[dayIdx] += mins;
      } else if (dt.getTime() >= prevMonday.getTime() && dt.getTime() < monday.getTime()) {
        prevWeekMinutes += mins;
      }
    };

    allCompletedSubmissions.forEach((sub) => {
      addMinutes(getSubmissionTimestamp(sub), getSubmissionDurationMinutes(sub));
    });

    chatMessageTimestamps.forEach((ts) => {
      addMinutes(ts, 1);
    });

    const todayIdx = (today.getDay() + 6) % 7;
    const bars = weekDayLabels.map((d, idx) => ({
      d,
      minutes: minutesThisWeek[idx],
      h: Math.round((minutesThisWeek[idx] / 60) * 10) / 10,
      isCurrent: idx === todayIdx,
    }));

    const totalThisWeekMinutes = minutesThisWeek.reduce((a, b) => a + b, 0);
    const totalThisWeekHours = Math.round((totalThisWeekMinutes / 60) * 10) / 10;
    const maxMinutes = Math.max(60, ...minutesThisWeek);
    const activeDays = minutesThisWeek.filter((m) => m > 0).length;
    const deltaPct =
      prevWeekMinutes > 0
        ? Math.round(((totalThisWeekMinutes - prevWeekMinutes) / prevWeekMinutes) * 100)
        : null;

    return {
      bars,
      maxMinutes,
      totalThisWeekHours,
      totalThisWeekMinutes,
      activeDays,
      deltaPct,
    };
  }, [allCompletedSubmissions, chatMessageTimestamps]);

  // 9. Real Hourly Distribution (from submissions & chat messages)
  const hourlyStats = useMemo(() => {
    const counts = [0, 0, 0, 0, 0, 0, 0];

    allCompletedSubmissions.forEach((sub) => {
      const ts = getSubmissionTimestamp(sub);
      if (ts > 0) {
        const idx = getHourBucketIndex(new Date(ts).getHours());
        counts[idx] += Math.max(1, Number(sub.total_questions) || 1);
      }
    });

    chatMessageTimestamps.forEach((ts) => {
      const idx = getHourBucketIndex(new Date(ts).getHours());
      counts[idx] += 1;
    });

    const total = counts.reduce((a, b) => a + b, 0);
    const maxVal = Math.max(1, ...counts);
    const peakIdx = total > 0 ? counts.indexOf(Math.max(...counts)) : -1;

    const bars = BUCKET_LABELS.map((d, idx) => ({
      d,
      count: counts[idx],
      pct: total > 0 ? Math.round((counts[idx] / maxVal) * 100) : 0,
      isPeak: idx === peakIdx,
    }));

    return {
      bars,
      total,
      peakLabel: peakIdx >= 0 ? BUCKET_PERIOD_NAMES[peakIdx] : null,
    };
  }, [allCompletedSubmissions, chatMessageTimestamps]);

  // 10. Recent Simulados Table (strictly real submissions)
  const recentTable = useMemo(() => {
    if (!hasSubmissions) return [];

    return [...filteredSubmissions]
      .reverse()
      .slice(0, 6)
      .map((sub) => {
        const matchExam = effectiveMockExams.find((m) => m.id === sub.mock_exam_id);
        const ts = getSubmissionTimestamp(sub);
        const dt = ts
          ? new Date(ts).toLocaleDateString('pt-BR', {
              day: '2-digit',
              month: 'short',
              year: 'numeric',
            })
          : 'Recente';
        const durMin = getSubmissionDurationMinutes(sub);
        return {
          title: sub.mock_exam_title || matchExam?.title || 'Simulado de Biologia',
          date: dt,
          grade: Number(sub.score || 0).toFixed(1).replace('.', ','),
          time: durMin > 0 ? `${durMin} min` : '—',
        };
      });
  }, [hasSubmissions, filteredSubmissions, effectiveMockExams]);

  // 11. Real Integrity Telemetry
  const telemetryStats = useMemo(() => {
    let tabSwitches = 0;
    let cleanExams = 0;
    let pastedCount = 0;
    let optionChanges = 0;

    filteredSubmissions.forEach((sub) => {
      const tel = parseTelemetry(sub.telemetry);
      const sw = Number(tel?.tabSwitches) || Number(tel?.tab_switch_count) || 0;
      tabSwitches += sw;
      if (sw === 0) cleanExams++;
      if (Array.isArray(tel?.pasted_texts)) pastedCount += tel.pasted_texts.length;
      if (tel?.optionChanges && typeof tel.optionChanges === 'object') {
        Object.values(tel.optionChanges).forEach((v: any) => {
          optionChanges += Number(v) || 0;
        });
      }
    });

    const cleanPct = hasSubmissions
      ? Math.round((cleanExams / filteredSubmissions.length) * 100)
      : null;

    return { cleanPct, tabSwitches, pastedCount, optionChanges };
  }, [filteredSubmissions, hasSubmissions]);

  const handleExportSummary = () => {
    const periodLabel =
      period === '30'
        ? 'Últimos 30 dias'
        : period === '90'
          ? 'Últimos 3 meses'
          : 'Todo o período';

    const text =
      `WSM ATHENAS — RESUMO DE DESEMPENHO EM BIOLOGIA\n` +
      `Aluno: ${userName || 'Estudante'}${userTurma ? ` (${userTurma})` : ''}\n` +
      `Disciplina: Biologia\n` +
      `Período: ${periodLabel}\n` +
      `--------------------------------------------------\n` +
      `Média dos simulados: ${hasSubmissions ? `${averageScore.toFixed(1).replace('.', ',')} / 10` : 'Sem simulados concluídos'}\n` +
      `Questões respondidas: ${questionMetrics.totalQuestions} (${questionMetrics.accuracyRate}% de acerto · ${questionMetrics.totalCorrect} corretas)\n` +
      `Tempo ativo: ${formatDurationReal(currentActiveSeconds)}\n` +
      `Simulados concluídos: ${filteredSubmissions.length}\n` +
      `Cadernos virtuais: ${notebookStats.count} (${notebookStats.pagesCount} páginas · ${notebookStats.stampedCount} com visto)\n` +
      `Perguntas ao Athenas IA: ${chatMessageTimestamps.length}\n` +
      `Engajamento na plataforma: ${engagementRatio}%\n` +
      `--------------------------------------------------\n` +
      `Relatório gerado em: ${new Date().toLocaleDateString('pt-BR')} ${new Date().toLocaleTimeString('pt-BR')}\n`;

    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `desempenho-biologia-${userName || 'aluno'}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast('Resumo de desempenho exportado com sucesso!');
  };

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-5 animate-fadeIn pb-16 font-sans text-[#f1f5f3] select-text">
      {toastMessage && (
        <div className="fixed bottom-6 right-6 bg-[#171e1b] border border-[#27322d] text-[#f1f5f3] px-4 py-3 rounded-xl text-xs shadow-2xl z-50 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#55e6b5]" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Top Bar Breadcrumb & Period Filter */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#27322d]">
        <div className="flex items-center gap-2 text-xs text-[#77827c]">
          <span>Área do aluno</span>
          <span>/</span>
          <span className="text-[#a5b0aa] font-medium">Meu desempenho</span>
        </div>

        <div className="flex items-center gap-2.5">
          <select
            value={period}
            onChange={(e) => {
              setPeriod(e.target.value as '30' | '90' | 'all');
              showToast(
                `Período alterado para ${e.target.options[e.target.selectedIndex].text.toLowerCase()}`
              );
            }}
            className="h-9 bg-[#111715] border border-[#27322d] rounded-lg px-3 text-xs text-[#a5b0aa] outline-none focus:border-[#55e6b5] transition-colors cursor-pointer"
            aria-label="Selecionar período"
          >
            <option value="all">Todo o período</option>
            <option value="90">Últimos 3 meses</option>
            <option value="30">Últimos 30 dias</option>
          </select>
        </div>
      </div>

      {/* Page Header */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[10px] font-semibold tracking-wider text-[#55e6b5] uppercase">
            <Dna className="w-3.5 h-3.5" />
            <span>Biologia · Seu progresso, em foco</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#f1f5f3] mt-1">
            Meu desempenho
          </h1>
          <p className="text-xs text-[#77827c] mt-1">
            Acompanhe sua evolução real em Biologia e identifique onde concentrar seus estudos.
          </p>
        </div>

        <button
          onClick={handleExportSummary}
          className="px-3.5 py-2 bg-transparent border border-[#27322d] hover:bg-[#171e1b] rounded-lg text-xs font-medium text-[#a5b0aa] hover:text-[#f1f5f3] transition-all flex items-center gap-2 shrink-0 self-start sm:self-auto cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 stroke-[1.8]" />
          <span>Exportar resumo</span>
        </button>
      </header>

      {/* 4 TOP STAT CARDS */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {/* Card 1: Média dos simulados */}
        <article className="p-4 bg-[#111715] border border-[#27322d] rounded-xl flex flex-col justify-between min-h-[124px]">
          <div className="flex items-center justify-between">
            <span className="text-xs text-[#a5b0aa]">Média em Biologia</span>
            <div className="w-7 h-7 rounded-lg bg-[#171e1b] flex items-center justify-center text-[#9eada5]">
              <TrendingUp className="w-3.5 h-3.5 stroke-[1.8]" />
            </div>
          </div>
          <div>
            <div className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#f1f5f3] leading-none mt-2">
              {hasSubmissions ? averageScore.toFixed(1).replace('.', ',') : '—'}
              {hasSubmissions && (
                <small className="text-sm font-normal text-[#a5b0aa]"> / 10</small>
              )}
            </div>
            <div className="text-[10px] text-[#77827c] mt-2">
              {!hasSubmissions ? (
                <span>Sem simulados concluídos neste período</span>
              ) : previousAverageDelta !== null ? (
                <>
                  <span
                    className={
                      previousAverageDelta >= 0
                        ? 'text-[#55e6b5] font-medium'
                        : 'text-rose-400 font-medium'
                    }
                  >
                    {previousAverageDelta >= 0 ? '↑' : '↓'}{' '}
                    {Math.abs(previousAverageDelta).toFixed(1).replace('.', ',')}
                  </span>{' '}
                  em relação ao período anterior
                </>
              ) : (
                <span>Baseado nos simulados concluídos</span>
              )}
            </div>
          </div>
        </article>

        {/* Card 2: Questões respondidas */}
        <article className="p-4 bg-[#111715] border border-[#27322d] rounded-xl flex flex-col justify-between min-h-[124px]">
          <div className="flex items-center justify-between">
            <span className="text-xs text-[#a5b0aa]">Questões respondidas</span>
            <div className="w-7 h-7 rounded-lg bg-[#171e1b] flex items-center justify-center text-[#9eada5]">
              <Target className="w-3.5 h-3.5 stroke-[1.8]" />
            </div>
          </div>
          <div>
            <div className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#f1f5f3] leading-none mt-2">
              {questionMetrics.totalQuestions.toLocaleString('pt-BR')}
            </div>
            <div className="text-[10px] text-[#77827c] mt-2">
              {questionMetrics.totalQuestions > 0 ? (
                <>
                  <span className="text-[#55e6b5] font-medium">
                    {questionMetrics.accuracyRate}% de acerto
                  </span>{' '}
                  · {questionMetrics.totalCorrect} corretas
                </>
              ) : (
                <span>Responda um simulado para ver seus acertos</span>
              )}
            </div>
          </div>
        </article>

        {/* Card 3: Tempo ativo */}
        <article className="p-4 bg-[#111715] border border-[#27322d] rounded-xl flex flex-col justify-between min-h-[124px]">
          <div className="flex items-center justify-between">
            <span className="text-xs text-[#a5b0aa]">Tempo ativo</span>
            <div className="w-7 h-7 rounded-lg bg-[#171e1b] flex items-center justify-center text-[#9eada5]">
              <Clock className="w-3.5 h-3.5 stroke-[1.8]" />
            </div>
          </div>
          <div>
            <div className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#f1f5f3] leading-none mt-2">
              {formatDurationReal(currentActiveSeconds)}
            </div>
            <div className="text-[10px] text-[#77827c] mt-2">
              Interagindo com aulas e exercícios
            </div>
          </div>
        </article>

        {/* Card 4: Simulados concluídos */}
        <article className="p-4 bg-[#111715] border border-[#27322d] rounded-xl flex flex-col justify-between min-h-[124px]">
          <div className="flex items-center justify-between">
            <span className="text-xs text-[#a5b0aa]">Simulados concluídos</span>
            <div className="w-7 h-7 rounded-lg bg-[#171e1b] flex items-center justify-center text-[#9eada5]">
              <ClipboardCheck className="w-3.5 h-3.5 stroke-[1.8]" />
            </div>
          </div>
          <div>
            <div className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#f1f5f3] leading-none mt-2">
              {filteredSubmissions.length}
            </div>
            <div className="text-[10px] text-[#77827c] mt-2">
              {period === 'all'
                ? `${allCompletedSubmissions.length} no total`
                : `${allCompletedSubmissions.length} no histórico completo`}
            </div>
          </div>
        </article>
      </section>

      {/* MAIN LAYOUT GRID: Evolução das Notas + Desempenho em Biologia */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
        {/* Panel 1: Evolução das notas */}
        <article className="lg:col-span-7 bg-[#111715] border border-[#27322d] rounded-xl p-4 sm:p-5 flex flex-col justify-between space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-[#f1f5f3]">Evolução das notas</div>
              <div className="text-[10px] text-[#77827c] mt-0.5">
                Pontuação nos simulados de Biologia ao longo do tempo
              </div>
            </div>

            <div className="flex items-center p-1 bg-[#0c110f] border border-[#27322d] rounded-lg gap-1 self-start sm:self-auto">
              {(['6', '10', 'all'] as const).map((r) => (
                <button
                  key={r}
                  onClick={() => setChartRange(r)}
                  className={`px-2.5 py-1 text-[10px] font-medium rounded-md transition-all cursor-pointer ${
                    chartRange === r
                      ? 'bg-[#171e1b] text-[#f1f5f3]'
                      : 'text-[#77827c] hover:text-[#a5b0aa]'
                  }`}
                >
                  {r === '6' ? '6 provas' : r === '10' ? '10 provas' : 'Tudo'}
                </button>
              ))}
            </div>
          </div>

          {scoreEvolutionData.length > 0 ? (
            <div className="h-56 w-full pt-2">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={scoreEvolutionData}
                  margin={{ top: 10, right: 10, left: -25, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="areaFillGradient" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#55e6b5" stopOpacity={0.22} />
                      <stop offset="100%" stopColor="#55e6b5" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="#25302a" strokeDasharray="3 5" vertical={false} />
                  <XAxis
                    dataKey="name"
                    stroke="#77827c"
                    fontSize={10}
                    dy={6}
                    tickLine={false}
                  />
                  <YAxis
                    stroke="#77827c"
                    fontSize={10}
                    domain={[0, 10]}
                    ticks={[0, 2, 4, 6, 8, 10]}
                    tickFormatter={(v) => String(v).replace('.', ',')}
                    tickLine={false}
                  />
                  <Tooltip content={<CustomChartTooltip unit=" / 10" />} />
                  <Area
                    type="monotone"
                    dataKey="nota"
                    name="Nota"
                    stroke="#55e6b5"
                    strokeWidth={2.4}
                    fill="url(#areaFillGradient)"
                    dot={{ fill: '#111715', r: 4, strokeWidth: 2, stroke: '#55e6b5' }}
                    activeDot={{ r: 6, fill: '#55e6b5', stroke: '#111715', strokeWidth: 2 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-56 w-full flex flex-col items-center justify-center text-center border border-dashed border-[#27322d] rounded-xl bg-[#0c110f]/50 px-4 gap-2">
              <BarChart3 className="w-7 h-7 text-[#41524a]" />
              <p className="text-xs font-medium text-[#a5b0aa]">
                Nenhum simulado de Biologia concluído neste período
              </p>
              <p className="text-[11px] text-[#77827c]">
                {allCompletedSubmissions.length > 0
                  ? `Você tem ${allCompletedSubmissions.length} simulado(s) no histórico completo.`
                  : 'Suas notas reais aparecerão aqui assim que você finalizar seu primeiro simulado.'}
              </p>
              {allCompletedSubmissions.length > 0 && period !== 'all' && (
                <button
                  onClick={() => setPeriod('all')}
                  className="mt-1 px-3 py-1.5 rounded-lg bg-[#171e1b] border border-[#27322d] hover:border-[#55e6b5] text-[11px] font-medium text-[#55e6b5] cursor-pointer transition-colors"
                >
                  Ver todo o período
                </button>
              )}
            </div>
          )}

          <div className="pt-2 border-t border-[#27322d] flex items-center justify-between text-[10px] text-[#77827c]">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-[#55e6b5]" />
              <span>Nota do simulado (Biologia)</span>
            </div>
            <span>Nota máxima: 10</span>
          </div>
        </article>

        {/* Panel 2: Desempenho em Biologia (real accuracy by simulado) */}
        <article className="lg:col-span-5 bg-[#111715] border border-[#27322d] rounded-xl p-4 sm:p-5 flex flex-col justify-between space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-[#f1f5f3]">Desempenho em Biologia</div>
              <div className="text-[10px] text-[#77827c] mt-0.5">
                Percentual de acertos por simulado concluído
              </div>
            </div>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#171e1b] border border-[#27322d] text-[10px] font-medium text-[#55e6b5]">
              <Dna className="w-3 h-3" />
              Biologia
            </span>
          </div>

          {biologyBreakdown.length > 0 ? (
            <div className="space-y-3.5 py-1">
              {biologyBreakdown.map((item, idx) => {
                const barColor = BAR_COLORS[idx % BAR_COLORS.length];
                return (
                  <div key={item.id} className="grid grid-cols-12 gap-2.5 items-center">
                    <div
                      className="col-span-5 text-[11px] text-[#a5b0aa] truncate"
                      title={`${item.label} — ${item.correct}/${item.questions} acertos`}
                    >
                      {item.label}
                    </div>
                    <div className="col-span-5 h-2 bg-[#252e29] rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-500"
                        style={{
                          width: `${Math.min(100, Math.max(2, item.accuracy))}%`,
                          backgroundColor: barColor,
                        }}
                      />
                    </div>
                    <div className="col-span-2 text-right text-[11px] font-semibold text-[#f1f5f3]">
                      {item.accuracy}%
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="flex-1 min-h-[160px] flex flex-col items-center justify-center text-center border border-dashed border-[#27322d] rounded-xl bg-[#0c110f]/50 px-4">
              <Dna className="w-6 h-6 text-[#41524a] mb-2" />
              <p className="text-xs font-medium text-[#a5b0aa]">
                Ainda sem avaliações de Biologia
              </p>
              <p className="text-[11px] text-[#77827c] mt-1">
                O WSM Athenas é focado exclusivamente em Biologia. Seus resultados reais serão exibidos aqui.
              </p>
            </div>
          )}

          <div className="pt-3 border-t border-[#27322d] flex items-center justify-between text-[10px] text-[#77827c]">
            <span>
              {biologyBreakdown.length}{' '}
              {biologyBreakdown.length === 1 ? 'simulado avaliado' : 'simulados avaliados'}
            </span>
            <span>
              Acertos gerais:{' '}
              <span className="text-[#55e6b5] font-medium">
                {questionMetrics.totalQuestions > 0 ? `${questionMetrics.accuracyRate}%` : '—'}
              </span>
            </span>
          </div>
        </article>
      </section>

      {/* LOWER GRID: Dias de estudo + Tempo de estudo por semana + Horário de estudo */}
      <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-3.5">
        {/* Panel 1: Dias de estudo (Real Heatmap) */}
        <article className="lg:col-span-4 bg-[#111715] border border-[#27322d] rounded-xl p-4 sm:p-5 flex flex-col justify-between space-y-4">
          <div className="flex items-start justify-between">
            <div>
              <div className="text-xs font-semibold text-[#f1f5f3]">Dias de estudo</div>
              <div className="text-[10px] text-[#77827c] mt-0.5">
                Atividade real nas últimas 4 semanas
              </div>
            </div>
            <span className="text-[10px] text-[#77827c]">4 semanas</span>
          </div>

          <div className="space-y-2 pt-1">
            <div className="grid grid-cols-8 gap-1.5 text-center text-[9px] text-[#77827c]">
              <span />
              {['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((d) => (
                <span key={d}>{d}</span>
              ))}
            </div>

            {heatmapGrid.map((weekRow, wIdx) => (
              <div key={wIdx} className="grid grid-cols-8 gap-1.5 items-center">
                <span className="text-[9px] text-[#77827c] truncate font-mono">
                  sem. {wIdx + 1}
                </span>
                {weekRow.map((cell) => {
                  let bgClass = cell.isFuture ? 'bg-[#171e1b]/40' : 'bg-[#202924]';
                  if (cell.level === 1) bgClass = 'bg-[#18382d]';
                  if (cell.level === 2) bgClass = 'bg-[#236246]';
                  if (cell.level === 3) bgClass = 'bg-[#31936a]';
                  if (cell.level >= 4) bgClass = 'bg-[#55c996]';

                  return (
                    <div
                      key={cell.date}
                      className={`aspect-square rounded-[3px] ${bgClass} transition-transform hover:scale-110 cursor-default`}
                      title={
                        cell.isFuture
                          ? `${cell.label} · Dia futuro`
                          : cell.raw === 0
                            ? `${cell.label} · Sem atividade registrada`
                            : `${cell.label} · Atividade registrada`
                      }
                    />
                  );
                })}
              </div>
            ))}
          </div>

          <div className="flex items-center gap-1 justify-end text-[9px] text-[#77827c] pt-2">
            <span>Menos</span>
            <span className="w-2.5 h-2.5 rounded-[2px] bg-[#202924]" />
            <span className="w-2.5 h-2.5 rounded-[2px] bg-[#18382d]" />
            <span className="w-2.5 h-2.5 rounded-[2px] bg-[#236246]" />
            <span className="w-2.5 h-2.5 rounded-[2px] bg-[#31936a]" />
            <span className="w-2.5 h-2.5 rounded-[2px] bg-[#55c996]" />
            <span>Mais</span>
          </div>
        </article>

        {/* Panel 2: Tempo de estudo na semana (Real) */}
        <article className="lg:col-span-4 bg-[#111715] border border-[#27322d] rounded-xl p-4 sm:p-5 flex flex-col justify-between space-y-4">
          <div className="flex items-start justify-between">
            <div>
              <div className="text-xs font-semibold text-[#f1f5f3]">
                Tempo de estudo na semana
              </div>
              <div className="text-[10px] text-[#77827c] mt-0.5">
                Simulados e conversas com Athenas IA
              </div>
            </div>
            <div className="text-xs text-[#77827c]">
              Total{' '}
              <strong className="text-[#f1f5f3] font-semibold">
                {weeklyStats.totalThisWeekHours.toFixed(1).replace('.', ',')} h
              </strong>
            </div>
          </div>

          <div className="h-32 flex items-end justify-between gap-2 pt-4 pb-2 border-b border-[#27322d]">
            {weeklyStats.bars.map((item) => {
              const heightPct =
                item.minutes > 0
                  ? Math.max(8, Math.round((item.minutes / weeklyStats.maxMinutes) * 100))
                  : 4;
              return (
                <div
                  key={item.d}
                  className="flex-1 flex flex-col items-center justify-end h-full relative group"
                >
                  <span className="text-[9px] text-[#a5b0aa] mb-1 font-mono">
                    {item.minutes >= 60
                      ? `${item.h.toFixed(1).replace('.', ',')}h`
                      : item.minutes > 0
                        ? `${item.minutes}m`
                        : '0'}
                  </span>
                  <div
                    className={`w-full max-w-[26px] rounded-t-md transition-all ${
                      item.minutes === 0
                        ? 'bg-[#202924]'
                        : item.isCurrent
                          ? 'bg-[#55e6b5]'
                          : 'bg-[#2c5142] group-hover:bg-[#7af0c8]'
                    }`}
                    style={{ height: `${heightPct}%` }}
                    title={`${item.d}: ${item.minutes} min registrados`}
                  />
                  <span className="text-[9px] text-[#77827c] mt-1.5">{item.d}</span>
                </div>
              );
            })}
          </div>

          <div className="flex items-center gap-6">
            <div>
              <div className="text-base font-semibold text-[#f1f5f3]">
                {weeklyStats.activeDays}{' '}
                <small className="text-[10px] text-[#77827c]">
                  {weeklyStats.activeDays === 1 ? 'dia' : 'dias'}
                </small>
              </div>
              <div className="text-[9px] text-[#77827c]">dias ativos esta semana</div>
            </div>
            {weeklyStats.deltaPct !== null && (
              <div>
                <div
                  className={`text-base font-semibold ${
                    weeklyStats.deltaPct >= 0 ? 'text-[#55e6b5]' : 'text-rose-400'
                  }`}
                >
                  {weeklyStats.deltaPct >= 0 ? '+' : ''}
                  {weeklyStats.deltaPct}%
                </div>
                <div className="text-[9px] text-[#77827c]">vs. semana anterior</div>
              </div>
            )}
          </div>
        </article>

        {/* Panel 3: Horário de estudo (Real) */}
        <article className="lg:col-span-4 bg-[#111715] border border-[#27322d] rounded-xl p-4 sm:p-5 flex flex-col justify-between space-y-4">
          <div>
            <div className="text-xs font-semibold text-[#f1f5f3]">Horário de estudo</div>
            <div className="text-[10px] text-[#77827c] mt-0.5">
              Atividade registrada por faixa horária
            </div>
          </div>

          <div className="h-32 flex items-end justify-between gap-1.5 pt-4 pb-2 border-b border-[#27322d]">
            {hourlyStats.bars.map((item) => (
              <div
                key={item.d}
                className="flex-1 flex flex-col items-center justify-end h-full relative group"
              >
                <div
                  className={`w-full max-w-[20px] rounded-t-md transition-all ${
                    item.count === 0
                      ? 'bg-[#202924]'
                      : item.isPeak
                        ? 'bg-[#55e6b5]'
                        : 'bg-[#344239] group-hover:bg-[#7af0c8]'
                  }`}
                  style={{ height: `${item.count > 0 ? Math.max(10, item.pct) : 4}%` }}
                  title={`${item.d}: ${item.count} registro(s)`}
                />
                <span className="text-[9px] text-[#77827c] mt-1.5">{item.d}</span>
              </div>
            ))}
          </div>

          <div className="text-xs text-[#a5b0aa]">
            {hourlyStats.peakLabel ? (
              <>
                Seu pico de atividade é{' '}
                <strong className="text-[#55e6b5] font-medium">{hourlyStats.peakLabel}</strong>
              </>
            ) : (
              <span className="text-[#77827c]">Sem registros de estudo ainda</span>
            )}
          </div>
        </article>
      </section>

      {/* BOTTOM GRID: Simulados Recentes + Atividade na Plataforma & Integridade */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
        {/* Panel 1: Simulados recentes */}
        <article className="lg:col-span-7 bg-[#111715] border border-[#27322d] rounded-xl p-4 sm:p-5 flex flex-col justify-between space-y-4">
          <div className="flex items-start justify-between">
            <div>
              <div className="text-xs font-semibold text-[#f1f5f3]">Simulados recentes</div>
              <div className="text-[10px] text-[#77827c] mt-0.5">
                Resultados e duração das suas últimas provas de Biologia
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#27322d] text-[10px] font-medium text-[#77827c]">
                  <th className="py-2 px-2">Simulado</th>
                  <th className="py-2 px-2">Disciplina</th>
                  <th className="py-2 px-2">Data</th>
                  <th className="py-2 px-2">Nota</th>
                  <th className="py-2 px-2">Tempo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#27322d]/60 text-xs">
                {recentTable.length > 0 ? (
                  recentTable.map((row, idx) => (
                    <tr key={idx} className="hover:bg-[#171e1b]/50 transition-colors">
                      <td className="py-2.5 px-2 text-[#f1f5f3] font-medium">{row.title}</td>
                      <td className="py-2.5 px-2">
                        <span className="inline-flex items-center px-2 py-0.5 rounded bg-[#202923] text-[#55e6b5] text-[10px]">
                          Biologia
                        </span>
                      </td>
                      <td className="py-2.5 px-2 text-[#a5b0aa] text-[11px]">{row.date}</td>
                      <td className="py-2.5 px-2 text-[#55e6b5] font-semibold">{row.grade}</td>
                      <td className="py-2.5 px-2 text-[#a5b0aa] text-[11px]">{row.time}</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td
                      colSpan={5}
                      className="py-8 text-center text-xs text-[#77827c]"
                    >
                      Você ainda não concluiu nenhum simulado de Biologia neste período.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </article>

        {/* Panel 2: Atividade na plataforma & Integridade */}
        <article className="lg:col-span-5 bg-[#111715] border border-[#27322d] rounded-xl p-4 sm:p-5 flex flex-col justify-between space-y-4">
          <div className="flex items-start justify-between">
            <div>
              <div className="text-xs font-semibold text-[#f1f5f3]">
                Atividade na plataforma
              </div>
              <div className="text-[10px] text-[#77827c] mt-0.5">
                Cadernos, acompanhamento e tutor IA
              </div>
            </div>
          </div>

          <div className="divide-y divide-[#27322d] text-xs">
            <div className="py-2.5 flex items-center justify-between">
              <div>
                <div className="text-[#a5b0aa] text-[11px]">Cadernos virtuais</div>
                <div className="text-[10px] text-[#77827c]">
                  {notebookStats.pagesCount}{' '}
                  {notebookStats.pagesCount === 1 ? 'página' : 'páginas'} ·{' '}
                  {notebookStats.stampedCount} com visto pedagógico
                </div>
              </div>
              <div className="text-lg font-semibold text-[#f1f5f3]">{notebookStats.count}</div>
            </div>

            <div className="py-2.5 flex items-center justify-between">
              <div>
                <div className="text-[#a5b0aa] text-[11px]">Aguardando revisão</div>
                <div className="text-[10px] text-[#77827c]">
                  Enviados para avaliação docente
                </div>
              </div>
              <div className="text-lg font-semibold text-[#f1f5f3]">
                {notebookStats.pendingReview}
              </div>
            </div>

            <div className="py-2.5 flex items-center justify-between">
              <div>
                <div className="text-[#a5b0aa] text-[11px]">Conversas com Athenas IA</div>
                <div className="text-[10px] text-[#77827c]">Perguntas enviadas ao tutor</div>
              </div>
              <div className="text-lg font-semibold text-[#f1f5f3]">
                {chatMessageTimestamps.length}
              </div>
            </div>

            <div className="py-2.5 flex items-center justify-between">
              <div>
                <div className="text-[#a5b0aa] text-[11px]">Tempo ativo / tempo aberto</div>
                <div className="text-[10px] text-[#77827c]">Engajamento na plataforma</div>
              </div>
              <div className="text-lg font-semibold text-[#f1f5f3]">
                {engagementRatio}
                <small className="text-xs text-[#77827c] font-normal">%</small>
              </div>
            </div>
          </div>

          {/* Integridade e Foco em Prova Dropdown */}
          <div className="pt-2 border-t border-[#27322d]">
            <button
              onClick={() => setIsIntegrityOpen(!isIntegrityOpen)}
              className="w-full flex items-center justify-between text-xs text-[#a5b0aa] hover:text-[#f1f5f3] py-1 text-left cursor-pointer"
            >
              <span>Integridade e foco em prova</span>
              <span className="text-base text-[#77827c] font-mono">
                {isIntegrityOpen ? '−' : '+'}
              </span>
            </button>

            {isIntegrityOpen && (
              <div className="pt-2 space-y-1.5 text-[11px] text-[#77827c] border-t border-[#27322d]/60 mt-1 animate-fadeIn">
                <div className="flex items-center justify-between">
                  <span>Provas sem troca de aba</span>
                  <b className="font-medium text-[#a5b0aa]">
                    {telemetryStats.cleanPct !== null ? `${telemetryStats.cleanPct}%` : '—'}
                  </b>
                </div>
                <div className="flex items-center justify-between">
                  <span>Saídas de aba detectadas</span>
                  <b className="font-medium text-[#a5b0aa]">{telemetryStats.tabSwitches}</b>
                </div>
                <div className="flex items-center justify-between">
                  <span>Colagens durante simulados</span>
                  <b className="font-medium text-[#a5b0aa]">{telemetryStats.pastedCount}</b>
                </div>
                <div className="flex items-center justify-between">
                  <span>Revisões de alternativa</span>
                  <b className="font-medium text-[#a5b0aa]">{telemetryStats.optionChanges}</b>
                </div>
              </div>
            )}
          </div>
        </article>
      </section>

      <footer className="pt-4 text-center text-[10px] text-[#58635d]">
        Dados reais de desempenho em Biologia · WSM Athenas Plataforma Educacional.
      </footer>
    </div>
  );
}
