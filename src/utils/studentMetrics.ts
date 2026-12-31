import { supabase } from '../supabase';

export interface StudentChatSessionSummary {
  id: string;
  title?: string | null;
  user_email?: string | null;
  created_at?: string | null;
}

export interface StudentChatMessageSummary {
  id: string;
  session_id: string;
  created_at: string;
}

export interface StudentChatMetrics {
  sessions: StudentChatSessionSummary[];
  sessionCount: number;
  userMessages: StudentChatMessageSummary[];
  userMessageCount: number;
  userMessageTimestamps: number[];
}

export interface StudentNotebookMetrics {
  count: number;
  pagesCount: number;
  stampedCount: number;
  pendingReview: number;
}

const SESSION_CHUNK_SIZE = 15;
const PAGE_SIZE = 1000;

export function chunkArray<T>(items: T[], size: number = SESSION_CHUNK_SIZE): T[][] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const step = Math.max(1, Math.floor(size));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += step) {
    chunks.push(items.slice(i, i + step));
  }
  return chunks;
}

/**
 * Canonical fetcher for a student's Athenas AI sessions and user messages.
 * Uses chunked `.in('session_id', ...)` queries and pagination so large session
 * histories never fail silently or truncate across Student, Teacher, or Parent views.
 */
export async function fetchStudentChatMetrics(rawEmail: string): Promise<StudentChatMetrics> {
  const cleanEmail = (rawEmail || '').toLowerCase().trim();
  if (!cleanEmail) {
    return {
      sessions: [],
      sessionCount: 0,
      userMessages: [],
      userMessageCount: 0,
      userMessageTimestamps: [],
    };
  }

  // 1. Fetch all sessions for this student (case-insensitive, paginated, deduplicated)
  const sessionsMap = new Map<string, StudentChatSessionSummary>();
  let sessionFrom = 0;
  while (true) {
    const { data, error } = await supabase
      .from('wsm_chat_sessions')
      .select('id, title, user_email, created_at')
      .ilike('user_email', cleanEmail)
      .order('created_at', { ascending: false })
      .range(sessionFrom, sessionFrom + PAGE_SIZE - 1);

    if (error) {
      throw error;
    }

    const batch = Array.isArray(data) ? data : [];
    for (const s of batch) {
      if (s?.id && !sessionsMap.has(s.id)) {
        sessionsMap.set(s.id, s as StudentChatSessionSummary);
      }
    }

    if (batch.length < PAGE_SIZE) break;
    sessionFrom += PAGE_SIZE;
  }

  const sessions = Array.from(sessionsMap.values());
  if (sessions.length === 0) {
    return {
      sessions: [],
      sessionCount: 0,
      userMessages: [],
      userMessageCount: 0,
      userMessageTimestamps: [],
    };
  }

  // 2. Fetch user-role messages in safe chunks (no giant URL query strings, no select('*'))
  const sessionIds = sessions.map((s) => s.id);
  const chunks = chunkArray(sessionIds, SESSION_CHUNK_SIZE);
  const messagesMap = new Map<string, StudentChatMessageSummary>();

  for (const chunk of chunks) {
    let msgFrom = 0;
    while (true) {
      const { data, error } = await supabase
        .from('wsm_chat_messages')
        .select('id, session_id, created_at')
        .eq('role', 'user')
        .in('session_id', chunk)
        .range(msgFrom, msgFrom + PAGE_SIZE - 1);

      if (error) {
        throw error;
      }

      const batch = Array.isArray(data) ? data : [];
      for (const m of batch) {
        if (m?.id && !messagesMap.has(m.id)) {
          messagesMap.set(m.id, m as StudentChatMessageSummary);
        }
      }

      if (batch.length < PAGE_SIZE) break;
      msgFrom += PAGE_SIZE;
    }
  }

  const userMessages = Array.from(messagesMap.values()).sort((a, b) => {
    const tA = a.created_at ? new Date(a.created_at).getTime() : 0;
    const tB = b.created_at ? new Date(b.created_at).getTime() : 0;
    return tA - tB;
  });

  const userMessageTimestamps = userMessages
    .map((m) => (m.created_at ? new Date(m.created_at).getTime() : NaN))
    .filter((t) => !Number.isNaN(t));

  return {
    sessions,
    sessionCount: sessions.length,
    userMessages,
    userMessageCount: userMessages.length,
    userMessageTimestamps,
  };
}

/**
 * Canonical fetcher for a student's virtual notebook counts and pages.
 * Reads directly from `student_notebooks` (the real table) and `notebook_reviews`
 * with zero localStorage fallback so counts never oscillate across reloads or roles.
 */
export async function fetchStudentNotebookMetrics(rawEmail: string): Promise<StudentNotebookMetrics> {
  const cleanEmail = (rawEmail || '').toLowerCase().trim();
  if (!cleanEmail) {
    return { count: 0, pagesCount: 0, stampedCount: 0, pendingReview: 0 };
  }

  const { data: dbNotebooks, error: nbErr } = await supabase
    .from('student_notebooks')
    .select('id, student_email, subject, pages, status, last_stamp')
    .ilike('student_email', cleanEmail);

  if (nbErr) {
    throw nbErr;
  }

  const nList = Array.isArray(dbNotebooks) ? dbNotebooks : [];
  let totalPages = 0;
  let stamped = 0;
  let pending = 0;

  for (const nb of nList) {
    let parsedPages: any[] = [];
    if (Array.isArray(nb?.pages)) {
      parsedPages = nb.pages;
    } else if (typeof nb?.pages === 'string') {
      try {
        const p = JSON.parse(nb.pages);
        if (Array.isArray(p)) parsedPages = p;
      } catch {
        parsedPages = [];
      }
    }
    totalPages += parsedPages.length;
    if (nb?.last_stamp || nb?.status === 'reviewed') stamped += 1;
    if (nb?.status === 'pending_review') pending += 1;
  }

  try {
    const { data: dbReviews } = await supabase
      .from('notebook_reviews')
      .select('id')
      .ilike('student_email', cleanEmail);
    if (Array.isArray(dbReviews) && dbReviews.length > 0) {
      stamped = Math.max(stamped, dbReviews.length);
    }
  } catch {
    // Keep notebook-derived stamp count if review table is inaccessible
  }

  return {
    count: nList.length,
    pagesCount: totalPages,
    stampedCount: stamped,
    pendingReview: pending,
  };
}
