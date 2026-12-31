/**
 * Shared score normalization, accuracy, and chart-series utilities
 * so every portal view (Student, Teacher, Admin) agrees on numbers and scales.
 */

export interface ExamLike {
  id?: string;
  title?: string;
  total_points?: number | string | null;
  questions?: any[] | string | null;
}

export interface SubmissionLike {
  id?: string;
  mock_exam_id?: string;
  mock_exam_title?: string;
  title?: string;
  score?: number | string | null;
  correct_count?: number | string | null;
  total_questions?: number | string | null;
  submitted_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  telemetry?: any;
}

export function parseQuestionsList(raw: any): any[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Resolves the real maximum points of a mock exam.
 * Prefers explicit total_points, then sum of question points, then total_questions.
 */
export function getExamMaxPoints(
  exam?: ExamLike | null,
  submission?: SubmissionLike | null
): number | null {
  const explicit = Number(exam?.total_points);
  if (Number.isFinite(explicit) && explicit > 0) {
    return explicit;
  }

  const questions = parseQuestionsList(exam?.questions);
  if (questions.length > 0) {
    const sum = questions.reduce((acc: number, q: any) => {
      const pts = Number(q?.points);
      return acc + (Number.isFinite(pts) && pts > 0 ? pts : 1.0);
    }, 0);
    if (sum > 0) return sum;
  }

  const totalQuestions = Number(submission?.total_questions);
  if (Number.isFinite(totalQuestions) && totalQuestions > 0) {
    return totalQuestions;
  }

  return null;
}

/**
 * Normalizes a raw submission score onto a unified 0–10 scale.
 * Returns null if the score is missing or non-numeric.
 */
export function normalizeScoreTo10(
  submission: SubmissionLike,
  exam?: ExamLike | null
): number | null {
  if (submission?.score === undefined || submission?.score === null || submission?.score === '') {
    return null;
  }
  const rawScore = Number(submission.score);
  if (!Number.isFinite(rawScore)) return null;

  const maxPts = getExamMaxPoints(exam, submission);
  if (maxPts && maxPts > 0) {
    const scaled = (rawScore / maxPts) * 10;
    return Math.round(Math.min(10, Math.max(0, scaled)) * 10) / 10;
  }

  // Fallback only if no max points metadata exists at all
  return Math.round(Math.min(10, Math.max(0, rawScore)) * 10) / 10;
}

/**
 * Computes real question accuracy strictly from correct_count / total_questions.
 * Never mixes score points with question counts.
 */
export function getSubmissionAccuracy(submissions: SubmissionLike[]): {
  totalCorrect: number;
  totalQuestions: number;
  accuracyRate: number;
} {
  let totalQuestions = 0;
  let totalCorrect = 0;

  for (const sub of submissions || []) {
    const qCount = Number(sub?.total_questions);
    const cCount = Number(sub?.correct_count);
    if (Number.isFinite(qCount) && qCount > 0) {
      totalQuestions += qCount;
      if (Number.isFinite(cCount) && cCount > 0) {
        totalCorrect += Math.min(cCount, qCount);
      }
    }
  }

  const accuracyRate =
    totalQuestions > 0 ? Math.round((totalCorrect / totalQuestions) * 100) : 0;

  return {
    totalCorrect: Math.round(totalCorrect * 10) / 10,
    totalQuestions,
    accuracyRate,
  };
}

export function getSubmissionTimeMs(sub: SubmissionLike): number {
  let tel = sub?.telemetry;
  if (typeof tel === 'string') {
    try {
      tel = JSON.parse(tel);
    } catch {
      tel = null;
    }
  }
  const raw = sub?.submitted_at || sub?.created_at || sub?.updated_at || tel?.started_at;
  if (!raw) return 0;
  const ms = new Date(raw).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

export interface NormalizedChartPoint {
  key: string;
  name: string;
  date: string;
  fullTitle: string;
  score: number;
  nota: number;
  rawScore: number;
  maxPoints: number | null;
}

/**
 * Sorts submissions chronologically and produces unique X-axis labels.
 * When multiple submissions occur on the same date, disambiguates with HH:mm (or #N if same minute).
 */
export function buildUniqueChartPoints(
  submissions: SubmissionLike[],
  mockExams: ExamLike[] = [],
  limit?: number
): NormalizedChartPoint[] {
  const valid = (submissions || [])
    .filter((sub) => sub?.score !== undefined && sub?.score !== null && sub?.score !== '')
    .sort((a, b) => getSubmissionTimeMs(a) - getSubmissionTimeMs(b));

  const slice = typeof limit === 'number' && limit > 0 ? valid.slice(-limit) : valid;

  const examMap = new Map<string, ExamLike>();
  (mockExams || []).forEach((ex) => {
    if (ex?.id) examMap.set(ex.id, ex);
  });

  // First pass: build base date strings and count duplicates
  const entries = slice.map((sub, idx) => {
    const exam = sub.mock_exam_id ? examMap.get(sub.mock_exam_id) : undefined;
    const ts = getSubmissionTimeMs(sub);
    const dt = ts > 0 ? new Date(ts) : null;
    const baseDate = dt
      ? dt
          .toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })
          .replace(/\./g, '')
      : `P${idx + 1}`;
    const timeStr = dt
      ? dt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
      : '';
    const dateWithTime = dt ? `${baseDate} às ${timeStr}` : baseDate;
    const maxPoints = getExamMaxPoints(exam, sub);
    const rawScore = Number(sub.score) || 0;
    const score10 = normalizeScoreTo10(sub, exam) ?? 0;
    const fullTitle =
      sub.mock_exam_title ||
      sub.title ||
      exam?.title ||
      `Simulado #${idx + 1}`;

    return {
      key: String(sub.id || `${sub.mock_exam_id || 'sim'}-${ts}-${idx}`),
      baseDate,
      timeStr,
      dateWithTime,
      fullTitle,
      score10,
      rawScore,
      maxPoints,
    };
  });

  const dateCounts = new Map<string, number>();
  entries.forEach((e) => {
    dateCounts.set(e.baseDate, (dateCounts.get(e.baseDate) || 0) + 1);
  });

  // Track duplicates even within the same baseDate + timeStr
  const labelCounts = new Map<string, number>();
  entries.forEach((e) => {
    const candidate =
      (dateCounts.get(e.baseDate) || 0) > 1 && e.timeStr
        ? `${e.baseDate} ${e.timeStr}`
        : e.baseDate;
    labelCounts.set(candidate, (labelCounts.get(candidate) || 0) + 1);
  });

  const seenLabels = new Map<string, number>();

  return entries.map((e) => {
    const candidate =
      (dateCounts.get(e.baseDate) || 0) > 1 && e.timeStr
        ? `${e.baseDate} ${e.timeStr}`
        : e.baseDate;

    let name = candidate;
    if ((labelCounts.get(candidate) || 0) > 1) {
      const nextIdx = (seenLabels.get(candidate) || 0) + 1;
      seenLabels.set(candidate, nextIdx);
      name = `${candidate} #${nextIdx}`;
    }

    return {
      key: e.key,
      name,
      date: e.dateWithTime,
      fullTitle: e.fullTitle,
      score: e.score10,
      nota: e.score10,
      rawScore: Math.round(e.rawScore * 10) / 10,
      maxPoints: e.maxPoints !== null ? Math.round(e.maxPoints * 10) / 10 : null,
    };
  });
}

export function formatScorePtBR(val: number): string {
  return val.toFixed(1).replace('.', ',');
}
