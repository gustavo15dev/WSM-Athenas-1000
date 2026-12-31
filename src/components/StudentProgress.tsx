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
  ChevronDown,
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
import {
  normalizeScoreTo10,
  getSubmissionAccuracy,
  buildUniqueChartPoints,
} from '../utils/scoreUtils';
import {
  fetchStudentChatMetrics,
  fetchStudentNotebookMetrics,
} from '../utils/studentMetrics';

interface StudentProgressProps {
  userEmail: string;
  userName: string;
  userTurma?: string;
  submissions?: MockSubmission[];
  mockExams?: MockExam[];
  openTimeSeconds?: number;
  activeTimeSeconds?: number;
  viewerRole?: 'student' | 'parent' | 'teacher';
}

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
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  const str = String(raw).trim();
  if (!str) return 0;
  if (/^\d{10,13}$/.test(str)) {
    const n = Number(str);
    return str.length === 10 ? n * 1000 : n;
  }
  const brMatch = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (brMatch) {
    const [, dd, mm, yyyy, hh = '0', min = '0'] = brMatch;
    return new Date(Number(yyyy), Number(mm) - 1, Number(dd), Number(hh), Number(min)).getTime();
  }
  const normalized = str.includes(' ') && !str.includes('T') ? str.replace(' ', 'T') : str;
  const ms = new Date(normalized).getTime();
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
      <div className="px-3.5 py-2.5 bg-[#121214]/95 backdrop-blur-xl border border-white/[0.12] rounded-2xl shadow-[0_12px_32px_rgba(0,0,0,0.55)] text-[12px] font-sans space-y-1 z-50">
        <p className="font-semibold text-[#f5f5f7] leading-snug">{data.fullTitle || label}</p>
        <div className="flex items-center gap-2 text-[11px] text-[#98989f]">
          <span className="text-[#3ee6a8] font-medium">Biologia</span>
          {data.date && (
            <>
              <span className="text-white/20">·</span>
              <span className="tabular-nums">{data.date}</span>
            </>
          )}
        </div>
        <p className="text-[#30d158] font-bold text-[13px] pt-1 border-t border-white/[0.08] tabular-nums">
          {Number(payload[0].value).toFixed(1).replace('.', ',')}{unit}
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
  viewerRole = 'student',
}: StudentProgressProps) {
  const cleanEmail = (userEmail || '').toLowerCase().trim();
  const isParent = viewerRole === 'parent';
  const studentFirstName = (userName || '').trim().split(/\s+/)[0] || 'o aluno';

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
  const [chatSessionCount, setChatSessionCount] = useState<number>(0);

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

      // Reset account-scoped states immediately so switching students never leaks stale metrics
      setDbSubmissions([]);
      setDbMockExams([]);
      setDbAnalyticsTimes({ open: 0, active: 0 });
      setNotebookStats({ count: 0, pagesCount: 0, stampedCount: 0, pendingReview: 0 });
      setChatMessageTimestamps([]);
      setChatSessionCount(0);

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
            .select('id, title, subject, class_name, deadline, description, teacher_name, teacher_email, created_at, questions')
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

      // 1. Saved notebooks & teacher stamps from real `student_notebooks` table (no localStorage fallback)
      try {
        const nbMetrics = await fetchStudentNotebookMetrics(cleanEmail);
        if (isMounted) {
          setNotebookStats(nbMetrics);
        }
      } catch {
        // leave empty state if request fails instead of oscillating with localStorage drafts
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

      // 3. Real Athenas AI chat messages timestamps (chunked & paginated, no localStorage fallback)
      try {
        const chatMetrics = await fetchStudentChatMetrics(cleanEmail);
        if (isMounted) {
          setChatMessageTimestamps(chatMetrics.userMessageTimestamps);
          setChatSessionCount(chatMetrics.sessionCount);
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

    const days = period === '30' ? 30 : 90;
    const cutoffDate = new Date();
    cutoffDate.setHours(0, 0, 0, 0);
    cutoffDate.setDate(cutoffDate.getDate() - days);
    const cutoff = cutoffDate.getTime();
    const prevCutoff = cutoff - days * 24 * 60 * 60 * 1000;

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

  const latestSubmissionDateLabel = useMemo(() => {
    if (allCompletedSubmissions.length === 0) return null;
    const latest = allCompletedSubmissions[allCompletedSubmissions.length - 1];
    const ts = getSubmissionTimestamp(latest);
    if (!ts) return null;
    return new Date(ts).toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }, [allCompletedSubmissions]);

  const hasSubmissions = filteredSubmissions.length > 0;

  // 4. Real Score (normalized 0–10) & Question Accuracy Metrics
  const averageScore = useMemo(() => {
    if (!hasSubmissions) return 0;
    const examMap = new Map<string, MockExam>();
    effectiveMockExams.forEach((m) => { if (m?.id) examMap.set(m.id, m); });
    const normalizedScores = filteredSubmissions
      .map((curr) => normalizeScoreTo10(curr, curr.mock_exam_id ? examMap.get(curr.mock_exam_id) : undefined))
      .filter((v): v is number => v !== null);
    if (normalizedScores.length === 0) return 0;
    const sum = normalizedScores.reduce((acc, v) => acc + v, 0);
    return Math.round((sum / normalizedScores.length) * 10) / 10;
  }, [filteredSubmissions, hasSubmissions, effectiveMockExams]);

  const previousAverageDelta = useMemo(() => {
    if (period === 'all' || !hasSubmissions || previousPeriodSubmissions.length === 0) return null;
    const examMap = new Map<string, MockExam>();
    effectiveMockExams.forEach((m) => { if (m?.id) examMap.set(m.id, m); });
    const prevScores = previousPeriodSubmissions
      .map((curr) => normalizeScoreTo10(curr, curr.mock_exam_id ? examMap.get(curr.mock_exam_id) : undefined))
      .filter((v): v is number => v !== null);
    if (prevScores.length === 0) return null;
    const prevAvg = prevScores.reduce((acc, v) => acc + v, 0) / prevScores.length;
    return Math.round((averageScore - prevAvg) * 10) / 10;
  }, [period, hasSubmissions, previousPeriodSubmissions, averageScore, effectiveMockExams]);

  const questionMetrics = useMemo(() => {
    return getSubmissionAccuracy(filteredSubmissions);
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
        const score = normalizeScoreTo10(sub, matchExam) ?? 0;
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

  // 6. Score Evolution Chart Data (strictly real submissions, normalized 0–10, unique date labels)
  const scoreEvolutionData = useMemo(() => {
    if (!hasSubmissions) return [];
    const sliceCount =
      chartRange === '6' ? 6 : chartRange === '10' ? 10 : undefined;
    return buildUniqueChartPoints(filteredSubmissions, effectiveMockExams, sliceCount);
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
        const score10 = normalizeScoreTo10(sub, matchExam);
        return {
          title: sub.mock_exam_title || matchExam?.title || 'Simulado de Biologia',
          date: dt,
          grade: score10 !== null ? `${score10.toFixed(1).replace('.', ',')}/10` : '—',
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
      `Perguntas ao Athenas IA: ${chatMessageTimestamps.length} (${chatSessionCount} ${chatSessionCount === 1 ? 'sessão' : 'sessões'})\n` +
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
    <div className="w-full max-w-[1080px] mx-auto space-y-[18px] animate-fadeIn pb-16 font-sans text-[#f5f5f7] select-text">
      {toastMessage && (
        <div className="fixed bottom-6 right-6 bg-[#161618]/95 backdrop-blur-xl border border-white/[0.12] text-[#f5f5f7] px-4 py-3 rounded-2xl text-[13px] shadow-[0_14px_38px_rgba(0,0,0,0.6)] z-50 flex items-center gap-2.5">
          <CheckCircle2 className="w-4 h-4 text-[#30d158] shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Top Crumb & Period Pill Selector */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-[13px] text-[#6e6e73]">
          <span>{isParent ? 'Área dos pais' : 'Área do aluno'}</span>
          <span className="text-white/25">/</span>
          <span className="text-[#f5f5f7] font-medium">
            {isParent ? `Desempenho de ${studentFirstName}` : 'Meu desempenho'}
          </span>
        </div>

        <div className="relative inline-flex items-center self-start sm:self-auto">
          <select
            value={period}
            onChange={(e) => {
              setPeriod(e.target.value as '30' | '90' | 'all');
              showToast(
                `Período alterado para ${e.target.options[e.target.selectedIndex].text.toLowerCase()}`
              );
            }}
            className="appearance-none h-[36px] bg-white/[0.045] hover:bg-white/[0.07] border border-white/[0.08] rounded-full pl-4 pr-9 text-[13px] font-medium text-[#f5f5f7] outline-none focus:border-[#30d158]/50 transition-colors cursor-pointer"
            aria-label="Selecionar período"
          >
            <option value="all" className="bg-[#121214] text-[#f5f5f7]">Todo o período</option>
            <option value="90" className="bg-[#121214] text-[#f5f5f7]">Últimos 3 meses</option>
            <option value="30" className="bg-[#121214] text-[#f5f5f7]">Últimos 30 dias</option>
          </select>
          <ChevronDown className="w-3.5 h-3.5 text-[#98989f] pointer-events-none absolute right-3" />
        </div>
      </div>

      {/* Title Row */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pt-1 pb-1">
        <div>
          <h1 className="text-[28px] sm:text-[32px] font-bold tracking-[-0.025em] leading-[1.12] text-[#f5f5f7]">
            {isParent ? `Desempenho de ${studentFirstName}` : 'Meu desempenho'}
          </h1>
          <p className="text-[14px] text-[#98989f] mt-1.5 leading-relaxed">
            {isParent
              ? `Acompanhe a evolução de ${studentFirstName} em Biologia e onde concentrar os estudos`
              : 'Acompanhe sua evolução em Biologia e descubra onde concentrar seus estudos'}
          </p>
        </div>

        <button
          onClick={handleExportSummary}
          className="h-[40px] px-[18px] bg-[rgba(48,209,88,0.14)] hover:bg-[rgba(48,209,88,0.22)] rounded-full text-[13.5px] font-semibold text-[#3ee6a8] transition-all flex items-center gap-2 shrink-0 self-start sm:self-auto cursor-pointer active:scale-[0.98]"
        >
          <Download className="w-4 h-4 stroke-[2]" />
          <span>Exportar resumo</span>
        </button>
      </header>

      {/* 4 TOP STAT CARDS */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-[14px]">
        {/* Card 1: Média dos simulados */}
        <article className="p-[18px] bg-white/[0.045] hover:bg-white/[0.06] border border-white/[0.08] rounded-[20px] flex flex-col justify-between min-h-[128px] transition-colors">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-[#98989f]">Média em Biologia</span>
            <div className="w-[26px] h-[26px] rounded-[8px] bg-[rgba(48,209,88,0.14)] flex items-center justify-center text-[#3ee6a8] shrink-0">
              <TrendingUp className="w-[15px] h-[15px] stroke-[2]" />
            </div>
          </div>
          <div>
            <div className="text-[26px] sm:text-[28px] font-bold tracking-[-0.02em] text-[#f5f5f7] leading-[1.1] mt-3 tabular-nums">
              {hasSubmissions ? averageScore.toFixed(1).replace('.', ',') : '—'}
              {hasSubmissions && (
                <small className="text-[15px] font-medium text-[#6e6e73] ml-0.5">/10</small>
              )}
            </div>
            <div className="text-[12px] text-[#6e6e73] mt-2 leading-snug">
              {!hasSubmissions ? (
                <span>Sem simulados no período</span>
              ) : previousAverageDelta !== null ? (
                <>
                  <span
                    className={
                      previousAverageDelta >= 0
                        ? 'text-[#30d158] font-semibold'
                        : 'text-rose-400 font-semibold'
                    }
                  >
                    {previousAverageDelta >= 0 ? '↑' : '↓'}{' '}
                    {Math.abs(previousAverageDelta).toFixed(1).replace('.', ',')}
                  </span>{' '}
                  vs. período anterior
                </>
              ) : (
                <span>Nos simulados concluídos</span>
              )}
            </div>
          </div>
        </article>

        {/* Card 2: Questões respondidas */}
        <article className="p-[18px] bg-white/[0.045] hover:bg-white/[0.06] border border-white/[0.08] rounded-[20px] flex flex-col justify-between min-h-[128px] transition-colors">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-[#98989f]">Questões</span>
            <div className="w-[26px] h-[26px] rounded-[8px] bg-[rgba(48,209,88,0.14)] flex items-center justify-center text-[#3ee6a8] shrink-0">
              <Target className="w-[15px] h-[15px] stroke-[2]" />
            </div>
          </div>
          <div>
            <div className="text-[26px] sm:text-[28px] font-bold tracking-[-0.02em] text-[#f5f5f7] leading-[1.1] mt-3 tabular-nums">
              {questionMetrics.totalQuestions.toLocaleString('pt-BR')}
            </div>
            <div className="text-[12px] text-[#6e6e73] mt-2 leading-snug">
              {questionMetrics.totalQuestions > 0 ? (
                <>
                  <span className="text-[#30d158] font-semibold">
                    {questionMetrics.accuracyRate}% acerto
                  </span>{' '}
                  · {questionMetrics.totalCorrect} corretas
                </>
              ) : (
                <span>{isParent ? 'Aguardando simulado concluído' : 'Faça um simulado para medir'}</span>
              )}
            </div>
          </div>
        </article>

        {/* Card 3: Tempo ativo */}
        <article className="p-[18px] bg-white/[0.045] hover:bg-white/[0.06] border border-white/[0.08] rounded-[20px] flex flex-col justify-between min-h-[128px] transition-colors">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-[#98989f]">Tempo ativo</span>
            <div className="w-[26px] h-[26px] rounded-[8px] bg-[rgba(48,209,88,0.14)] flex items-center justify-center text-[#3ee6a8] shrink-0">
              <Clock className="w-[15px] h-[15px] stroke-[2]" />
            </div>
          </div>
          <div>
            <div className="text-[26px] sm:text-[28px] font-bold tracking-[-0.02em] text-[#f5f5f7] leading-[1.1] mt-3 tabular-nums">
              {formatDurationReal(currentActiveSeconds)}
            </div>
            <div className="text-[12px] text-[#6e6e73] mt-2 leading-snug">
              Em aulas e exercícios
            </div>
          </div>
        </article>

        {/* Card 4: Simulados concluídos */}
        <article className="p-[18px] bg-white/[0.045] hover:bg-white/[0.06] border border-white/[0.08] rounded-[20px] flex flex-col justify-between min-h-[128px] transition-colors">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-[#98989f]">Simulados feitos</span>
            <div className="w-[26px] h-[26px] rounded-[8px] bg-[rgba(48,209,88,0.14)] flex items-center justify-center text-[#3ee6a8] shrink-0">
              <ClipboardCheck className="w-[15px] h-[15px] stroke-[2]" />
            </div>
          </div>
          <div>
            <div className="text-[26px] sm:text-[28px] font-bold tracking-[-0.02em] text-[#f5f5f7] leading-[1.1] mt-3 tabular-nums">
              {filteredSubmissions.length}
            </div>
            <div className="text-[12px] text-[#6e6e73] mt-2 leading-snug">
              {period === 'all'
                ? `${allCompletedSubmissions.length} no total`
                : `${allCompletedSubmissions.length} no histórico`}
            </div>
          </div>
        </article>
      </section>

      {/* MAIN LAYOUT GRID: Evolução das Notas + Desempenho em Biologia */}
      <section className="grid grid-cols-1 lg:grid-cols-[1.9fr_1fr] gap-[14px] items-start">
        {/* Panel 1: Evolução das notas */}
        <article className="bg-white/[0.045] border border-white/[0.08] rounded-[20px] p-5 sm:p-[22px] flex flex-col justify-between gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-[#f5f5f7]">
                Evolução das notas
              </h2>
              <p className="text-[12.5px] text-[#6e6e73] mt-0.5">
                Pontuação nos simulados de Biologia ao longo do tempo
              </p>
            </div>

            <div className="inline-flex items-center p-[3px] bg-white/[0.055] rounded-full gap-0.5 self-start sm:self-auto">
              {(['6', '10', 'all'] as const).map((r) => (
                <button
                  key={r}
                  onClick={() => setChartRange(r)}
                  className={`px-3 py-1.5 text-[12px] rounded-full transition-all cursor-pointer min-h-[28px] ${
                    chartRange === r
                      ? 'bg-white/[0.14] text-white font-semibold shadow-sm'
                      : 'text-[#98989f] hover:text-[#f5f5f7] font-medium'
                  }`}
                >
                  {r === '6' ? '6 provas' : r === '10' ? '10 provas' : 'Tudo'}
                </button>
              ))}
            </div>
          </div>

          {scoreEvolutionData.length > 0 ? (
            <div className="h-[240px] w-full pt-1">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={scoreEvolutionData}
                  margin={{ top: 12, right: 12, left: -24, bottom: 2 }}
                >
                  <defs>
                    <linearGradient id="areaFillGradient" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#30d158" stopOpacity={0.28} />
                      <stop offset="100%" stopColor="#30d158" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="rgba(255,255,255,0.06)" strokeDasharray="3 5" vertical={false} />
                  <XAxis
                    dataKey="name"
                    stroke="#6e6e73"
                    fontSize={11}
                    dy={8}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis
                    stroke="#6e6e73"
                    fontSize={11}
                    domain={[0, 10]}
                    ticks={[0, 2, 4, 6, 8, 10]}
                    tickFormatter={(v) => String(v).replace('.', ',')}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip content={<CustomChartTooltip unit=" / 10" />} cursor={{ stroke: 'rgba(62,230,168,0.22)', strokeWidth: 1 }} />
                  <Area
                    type="monotone"
                    dataKey="nota"
                    name="Nota"
                    stroke="#30d158"
                    strokeWidth={2.5}
                    fill="url(#areaFillGradient)"
                    dot={{ fill: '#000000', r: 4, strokeWidth: 2.2, stroke: '#30d158' }}
                    activeDot={{ r: 6, fill: '#30d158', stroke: '#000000', strokeWidth: 2 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-[240px] w-full flex flex-col items-center justify-center text-center border border-dashed border-white/[0.1] rounded-[16px] bg-white/[0.02] px-6 gap-2">
              <div className="w-11 h-11 rounded-full bg-[rgba(48,209,88,0.12)] flex items-center justify-center text-[#3ee6a8] mb-1">
                <BarChart3 className="w-5 h-5" />
              </div>
              <p className="text-[14px] font-semibold text-[#f5f5f7]">
                Nenhum simulado de Biologia concluído
              </p>
              <p className="text-[12.5px] text-[#6e6e73] max-w-[300px]">
                {allCompletedSubmissions.length > 0
                  ? isParent
                    ? `${studentFirstName} tem ${allCompletedSubmissions.length} simulado(s) no histórico completo.`
                    : `Você tem ${allCompletedSubmissions.length} simulado(s) no histórico completo.`
                  : isParent
                    ? `As notas reais de ${studentFirstName} aparecerão aqui assim que o primeiro simulado for finalizado.`
                    : 'Suas notas reais aparecerão aqui assim que você finalizar seu primeiro simulado.'}
              </p>
              {allCompletedSubmissions.length > 0 && period !== 'all' && (
                <button
                  onClick={() => setPeriod('all')}
                  className="mt-2 h-[34px] px-4 rounded-full bg-[rgba(48,209,88,0.14)] hover:bg-[rgba(48,209,88,0.22)] text-[12.5px] font-semibold text-[#3ee6a8] cursor-pointer transition-colors"
                >
                  Ver todo o período
                </button>
              )}
            </div>
          )}

          <div className="pt-3 border-t border-white/[0.06] flex items-center justify-between text-[12px] text-[#6e6e73]">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-[#30d158]" />
              <span>Nota do simulado (Biologia)</span>
            </div>
            <span>Nota máxima: 10</span>
          </div>
        </article>

        {/* Panel 2: Desempenho em Biologia (real accuracy by simulado — ONLY Biology) */}
        <article className="bg-white/[0.045] border border-white/[0.08] rounded-[20px] p-5 sm:p-[22px] flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-[#f5f5f7]">
                Biologia
              </h2>
              <p className="text-[12.5px] text-[#6e6e73] mt-0.5">
                Acertos por simulado concluído
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 px-2.5 h-[26px] rounded-full bg-[rgba(48,209,88,0.14)] text-[11.5px] font-semibold text-[#3ee6a8] shrink-0">
              <Dna className="w-3.5 h-3.5" />
              Biologia
            </span>
          </div>

          {biologyBreakdown.length > 0 ? (
            <div className="divide-y divide-white/[0.05]">
              {biologyBreakdown.map((item) => (
                <div
                  key={item.id}
                  className="py-3 first:pt-1 last:pb-1 flex items-center gap-3"
                  title={`${item.label} — ${item.correct}/${item.questions} acertos`}
                >
                  <div className="w-[32px] h-[32px] rounded-[9px] bg-[rgba(48,209,88,0.14)] text-[#3ee6a8] flex items-center justify-center shrink-0">
                    <Dna className="w-4 h-4 stroke-[2]" />
                  </div>
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-medium text-[#f5f5f7] truncate">
                        {item.label}
                      </span>
                      <span className="text-[13px] font-semibold text-[#f5f5f7] tabular-nums shrink-0">
                        {item.accuracy}%
                      </span>
                    </div>
                    <div className="w-full h-[6px] bg-white/[0.08] rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#25b84e] to-[#3ee6a8] transition-all duration-500"
                        style={{
                          width: `${Math.min(100, Math.max(3, item.accuracy))}%`,
                        }}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="min-h-[190px] flex flex-col items-center justify-center text-center border border-dashed border-white/[0.1] rounded-[16px] bg-white/[0.02] px-5">
              <div className="w-10 h-10 rounded-full bg-[rgba(48,209,88,0.12)] flex items-center justify-center text-[#3ee6a8] mb-2.5">
                <Dna className="w-5 h-5" />
              </div>
              <p className="text-[13.5px] font-semibold text-[#f5f5f7]">
                Ainda sem avaliações
              </p>
              <p className="text-[12px] text-[#6e6e73] mt-1 leading-relaxed">
                {isParent
                  ? `O WSM Athenas é exclusivo de Biologia. Os resultados reais de ${studentFirstName} aparecerão aqui.`
                  : 'O WSM Athenas é exclusivo de Biologia. Seus resultados reais aparecerão aqui.'}
              </p>
            </div>
          )}

          <div className="pt-3 border-t border-white/[0.06] flex items-center justify-between text-[12px] text-[#6e6e73]">
            <span>
              {biologyBreakdown.length}{' '}
              {biologyBreakdown.length === 1 ? 'simulado avaliado' : 'simulados avaliados'}
            </span>
            <span>
              Geral:{' '}
              <span className="text-[#30d158] font-semibold tabular-nums">
                {questionMetrics.totalQuestions > 0 ? `${questionMetrics.accuracyRate}%` : '—'}
              </span>
            </span>
          </div>
        </article>
      </section>

      {/* LOWER GRID: Dias de estudo + Tempo de estudo por semana + Horário de estudo */}
      <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-[14px]">
        {/* Panel 1: Dias de estudo (Real Heatmap) */}
        <article className="lg:col-span-4 bg-white/[0.045] border border-white/[0.08] rounded-[20px] p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-[15px] font-semibold text-[#f5f5f7]">Dias de estudo</h3>
              <p className="text-[12px] text-[#6e6e73] mt-0.5">
                Atividade real nas últimas 4 semanas
              </p>
            </div>
            <span className="text-[11.5px] text-[#6e6e73] shrink-0">4 semanas</span>
          </div>

          <div className="space-y-2 pt-1">
            <div className="grid grid-cols-8 gap-1.5 text-center text-[10px] text-[#6e6e73]">
              <span />
              {['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((d) => (
                <span key={d}>{d}</span>
              ))}
            </div>

            {heatmapGrid.map((weekRow, wIdx) => (
              <div key={wIdx} className="grid grid-cols-8 gap-1.5 items-center">
                <span className="text-[10px] text-[#6e6e73] truncate tabular-nums">
                  sem. {wIdx + 1}
                </span>
                {weekRow.map((cell) => {
                  let bgClass = cell.isFuture ? 'bg-white/[0.025]' : 'bg-white/[0.06]';
                  if (cell.level === 1) bgClass = 'bg-[#123d23]';
                  if (cell.level === 2) bgClass = 'bg-[#1c6b39]';
                  if (cell.level === 3) bgClass = 'bg-[#289e50]';
                  if (cell.level >= 4) bgClass = 'bg-[#3ee6a8]';

                  return (
                    <div
                      key={cell.date}
                      className={`aspect-square rounded-[5px] ${bgClass} transition-transform hover:scale-110 cursor-default`}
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

          <div className="flex items-center gap-1.5 justify-end text-[10.5px] text-[#6e6e73] pt-1">
            <span>Menos</span>
            <span className="w-2.5 h-2.5 rounded-[3px] bg-white/[0.06]" />
            <span className="w-2.5 h-2.5 rounded-[3px] bg-[#123d23]" />
            <span className="w-2.5 h-2.5 rounded-[3px] bg-[#1c6b39]" />
            <span className="w-2.5 h-2.5 rounded-[3px] bg-[#289e50]" />
            <span className="w-2.5 h-2.5 rounded-[3px] bg-[#3ee6a8]" />
            <span>Mais</span>
          </div>
        </article>

        {/* Panel 2: Tempo de estudo na semana (Real) */}
        <article className="lg:col-span-4 bg-white/[0.045] border border-white/[0.08] rounded-[20px] p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-[15px] font-semibold text-[#f5f5f7]">
                Tempo na semana
              </h3>
              <p className="text-[12px] text-[#6e6e73] mt-0.5">
                Simulados e conversas com Athenas IA
              </p>
            </div>
            <div className="text-[12px] text-[#98989f] shrink-0 tabular-nums">
              Total{' '}
              <strong className="text-[#f5f5f7] font-semibold">
                {weeklyStats.totalThisWeekHours.toFixed(1).replace('.', ',')} h
              </strong>
            </div>
          </div>

          <div className="h-[132px] flex items-end justify-between gap-2 pt-4 pb-2 border-b border-white/[0.06]">
            {weeklyStats.bars.map((item) => {
              const heightPct =
                item.minutes > 0
                  ? Math.max(10, Math.round((item.minutes / weeklyStats.maxMinutes) * 100))
                  : 5;
              return (
                <div
                  key={item.d}
                  className="flex-1 flex flex-col items-center justify-end h-full relative group"
                >
                  <span className="text-[10px] text-[#98989f] mb-1.5 tabular-nums">
                    {item.minutes >= 60
                      ? `${item.h.toFixed(1).replace('.', ',')}h`
                      : item.minutes > 0
                        ? `${item.minutes}m`
                        : '0'}
                  </span>
                  <div
                    className={`w-full max-w-[26px] rounded-full transition-all ${
                      item.minutes === 0
                        ? 'bg-white/[0.08]'
                        : item.isCurrent
                          ? 'bg-gradient-to-t from-[#25b84e] to-[#3ee6a8]'
                          : 'bg-[#30d158]/40 group-hover:bg-[#3ee6a8]/80'
                    }`}
                    style={{ height: `${heightPct}%` }}
                    title={`${item.d}: ${item.minutes} min registrados`}
                  />
                  <span className="text-[10.5px] text-[#6e6e73] mt-2">{item.d}</span>
                </div>
              );
            })}
          </div>

          <div className="flex items-center gap-6">
            <div>
              <div className="text-[18px] font-bold tracking-[-0.02em] text-[#f5f5f7] tabular-nums">
                {weeklyStats.activeDays}{' '}
                <small className="text-[11.5px] font-medium text-[#6e6e73]">
                  {weeklyStats.activeDays === 1 ? 'dia' : 'dias'}
                </small>
              </div>
              <div className="text-[11px] text-[#6e6e73]">ativos nesta semana</div>
            </div>
            {weeklyStats.deltaPct !== null && (
              <div>
                <div
                  className={`text-[18px] font-bold tracking-[-0.02em] tabular-nums ${
                    weeklyStats.deltaPct >= 0 ? 'text-[#30d158]' : 'text-rose-400'
                  }`}
                >
                  {weeklyStats.deltaPct >= 0 ? '+' : ''}
                  {weeklyStats.deltaPct}%
                </div>
                <div className="text-[11px] text-[#6e6e73]">vs. semana anterior</div>
              </div>
            )}
          </div>
        </article>

        {/* Panel 3: Horário de estudo (Real) */}
        <article className="lg:col-span-4 bg-white/[0.045] border border-white/[0.08] rounded-[20px] p-5 flex flex-col justify-between gap-4">
          <div>
            <h3 className="text-[15px] font-semibold text-[#f5f5f7]">Horário de estudo</h3>
            <p className="text-[12px] text-[#6e6e73] mt-0.5">
              Atividade registrada por faixa horária
            </p>
          </div>

          <div className="h-[132px] flex items-end justify-between gap-2 pt-4 pb-2 border-b border-white/[0.06]">
            {hourlyStats.bars.map((item) => (
              <div
                key={item.d}
                className="flex-1 flex flex-col items-center justify-end h-full relative group"
              >
                <div
                  className={`w-full max-w-[20px] rounded-full transition-all ${
                    item.count === 0
                      ? 'bg-white/[0.08]'
                      : item.isPeak
                        ? 'bg-gradient-to-t from-[#25b84e] to-[#3ee6a8]'
                        : 'bg-white/[0.18] group-hover:bg-[#3ee6a8]/75'
                  }`}
                  style={{ height: `${item.count > 0 ? Math.max(12, item.pct) : 5}%` }}
                  title={`${item.d}: ${item.count} registro(s)`}
                />
                <span className="text-[10.5px] text-[#6e6e73] mt-2">{item.d}</span>
              </div>
            ))}
          </div>

          <div className="text-[12.5px] text-[#98989f]">
            {hourlyStats.peakLabel ? (
              <>
                {isParent ? `O pico de atividade de ${studentFirstName} é ` : 'Seu pico de atividade é '}
                <strong className="text-[#3ee6a8] font-semibold">{hourlyStats.peakLabel}</strong>
              </>
            ) : (
              <span className="text-[#6e6e73]">Sem registros de estudo ainda</span>
            )}
          </div>
        </article>
      </section>

      {/* BOTTOM GRID: Simulados Recentes + Atividade na Plataforma & Integridade */}
      <section className="grid grid-cols-1 lg:grid-cols-[1.5fr_1fr] gap-[14px] items-start">
        {/* Panel 1: Simulados recentes */}
        <article className="bg-white/[0.045] border border-white/[0.08] rounded-[20px] p-5 sm:p-[22px] flex flex-col gap-4">
          <div>
            <h3 className="text-[16px] font-semibold text-[#f5f5f7]">Simulados recentes</h3>
            <p className="text-[12.5px] text-[#6e6e73] mt-0.5">
              {isParent
                ? `Resultados e duração das últimas provas de Biologia de ${studentFirstName}`
                : 'Resultados e duração das suas últimas provas de Biologia'}
            </p>
          </div>

          <div className="overflow-x-auto -mx-2 px-2">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.07] text-[11.5px] font-medium text-[#6e6e73]">
                  <th className="py-2.5 pr-3">Simulado</th>
                  <th className="py-2.5 px-3">Disciplina</th>
                  <th className="py-2.5 px-3">Data</th>
                  <th className="py-2.5 px-3">Nota</th>
                  <th className="py-2.5 pl-3 text-right">Tempo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-[13px]">
                {recentTable.length > 0 ? (
                  recentTable.map((row, idx) => (
                    <tr key={idx} className="hover:bg-white/[0.03] transition-colors">
                      <td className="py-3 pr-3 text-[#f5f5f7] font-medium">{row.title}</td>
                      <td className="py-3 px-3">
                        <span className="inline-flex items-center px-2.5 h-[22px] rounded-full bg-[rgba(48,209,88,0.14)] text-[#3ee6a8] text-[11px] font-semibold">
                          Biologia
                        </span>
                      </td>
                      <td className="py-3 px-3 text-[#98989f] text-[12px] tabular-nums whitespace-nowrap">
                        {row.date}
                      </td>
                      <td className="py-3 px-3 text-[#30d158] font-bold tabular-nums">{row.grade}</td>
                      <td className="py-3 pl-3 text-right text-[#98989f] text-[12px] tabular-nums whitespace-nowrap">
                        {row.time}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td
                      colSpan={5}
                      className="py-10 text-center text-[13px] text-[#6e6e73]"
                    >
                      <div className="space-y-2">
                        <p>
                          {isParent
                            ? `${studentFirstName} ainda não concluiu nenhum simulado de Biologia neste período`
                            : 'Você ainda não concluiu nenhum simulado de Biologia neste período'}
                          {latestSubmissionDateLabel && period !== 'all'
                            ? ` (último envio em ${latestSubmissionDateLabel}).`
                            : '.'}
                        </p>
                        {allCompletedSubmissions.length > 0 && period !== 'all' && (
                          <button
                            onClick={() => setPeriod('all')}
                            className="h-[32px] px-4 rounded-full bg-[rgba(48,209,88,0.14)] hover:bg-[rgba(48,209,88,0.22)] text-[12px] font-semibold text-[#3ee6a8] cursor-pointer transition-colors"
                          >
                            Ver todo o período
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </article>

        {/* Panel 2: Atividade na plataforma & Integridade */}
        <article className="bg-white/[0.045] border border-white/[0.08] rounded-[20px] p-5 sm:p-[22px] flex flex-col gap-3">
          <div>
            <h3 className="text-[16px] font-semibold text-[#f5f5f7]">
              Atividade na plataforma
            </h3>
            <p className="text-[12.5px] text-[#6e6e73] mt-0.5">
              Cadernos, acompanhamento e tutor IA
            </p>
          </div>

          <div className="divide-y divide-white/[0.06]">
            <div className="py-3 flex items-center justify-between gap-3">
              <div>
                <div className="text-[13px] font-medium text-[#f5f5f7]">Cadernos virtuais</div>
                <div className="text-[11.5px] text-[#6e6e73] mt-0.5">
                  {notebookStats.pagesCount}{' '}
                  {notebookStats.pagesCount === 1 ? 'página' : 'páginas'} ·{' '}
                  {notebookStats.stampedCount} com visto
                </div>
              </div>
              <div className="text-[20px] font-bold text-[#f5f5f7] tabular-nums">
                {notebookStats.count}
              </div>
            </div>

            <div className="py-3 flex items-center justify-between gap-3">
              <div>
                <div className="text-[13px] font-medium text-[#f5f5f7]">Aguardando revisão</div>
                <div className="text-[11.5px] text-[#6e6e73] mt-0.5">
                  Enviados para avaliação docente
                </div>
              </div>
              <div className="text-[20px] font-bold text-[#f5f5f7] tabular-nums">
                {notebookStats.pendingReview}
              </div>
            </div>

            <div className="py-3 flex items-center justify-between gap-3">
              <div>
                <div className="text-[13px] font-medium text-[#f5f5f7]">Conversas com Athenas IA</div>
                <div className="text-[11.5px] text-[#6e6e73] mt-0.5">
                  Perguntas enviadas · {chatSessionCount}{' '}
                  {chatSessionCount === 1 ? 'sessão' : 'sessões'}
                </div>
              </div>
              <div className="text-[20px] font-bold text-[#f5f5f7] tabular-nums">
                {chatMessageTimestamps.length}
              </div>
            </div>

            <div className="py-3 flex items-center justify-between gap-3">
              <div>
                <div className="text-[13px] font-medium text-[#f5f5f7]">Tempo ativo / aberto</div>
                <div className="text-[11.5px] text-[#6e6e73] mt-0.5">Engajamento na plataforma</div>
              </div>
              <div className="text-[20px] font-bold text-[#f5f5f7] tabular-nums">
                {engagementRatio}
                <small className="text-[12.5px] text-[#6e6e73] font-medium ml-0.5">%</small>
              </div>
            </div>
          </div>

          {/* Integridade e Foco em Prova Dropdown */}
          <div className="pt-2 border-t border-white/[0.06]">
            <button
              onClick={() => setIsIntegrityOpen(!isIntegrityOpen)}
              className="w-full flex items-center justify-between text-[13px] font-medium text-[#98989f] hover:text-[#f5f5f7] py-1 text-left cursor-pointer transition-colors"
            >
              <span>Integridade e foco em prova</span>
              <span className="text-[18px] leading-none text-[#6e6e73] font-normal">
                {isIntegrityOpen ? '−' : '+'}
              </span>
            </button>

            {isIntegrityOpen && (
              <div className="pt-2.5 space-y-2 text-[12px] text-[#98989f] border-t border-white/[0.05] mt-1.5 animate-fadeIn">
                <div className="flex items-center justify-between">
                  <span>Provas sem troca de aba</span>
                  <b className="font-semibold text-[#f5f5f7] tabular-nums">
                    {telemetryStats.cleanPct !== null ? `${telemetryStats.cleanPct}%` : '—'}
                  </b>
                </div>
                <div className="flex items-center justify-between">
                  <span>Saídas de aba detectadas</span>
                  <b className="font-semibold text-[#f5f5f7] tabular-nums">{telemetryStats.tabSwitches}</b>
                </div>
                <div className="flex items-center justify-between">
                  <span>Colagens durante simulados</span>
                  <b className="font-semibold text-[#f5f5f7] tabular-nums">{telemetryStats.pastedCount}</b>
                </div>
                <div className="flex items-center justify-between">
                  <span>Revisões de alternativa</span>
                  <b className="font-semibold text-[#f5f5f7] tabular-nums">{telemetryStats.optionChanges}</b>
                </div>
              </div>
            )}
          </div>
        </article>
      </section>

      <footer className="pt-4 text-center text-[11.5px] text-[#6e6e73]">
        Dados reais de desempenho em Biologia · WSM Athenas Plataforma Educacional
      </footer>
    </div>
  );
}
