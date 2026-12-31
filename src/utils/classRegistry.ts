import { supabase } from '../supabase';

export interface CanonicalClass {
  id: string;
  name: string;
  access_code?: string | null;
  teacher_email?: string | null;
  student_emails?: string[];
}

export function normalizeClassKey(name: string | null | undefined): string {
  return String(name || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

export function parseStudentEmailsField(raw: any): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((e) => String(e).toLowerCase().trim()).filter(Boolean);
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((e) => String(e).toLowerCase().trim()).filter(Boolean);
      }
    } catch {
      // Fallback to comma-separated string
    }
    return raw
      .split(',')
      .map((s) => s.toLowerCase().trim())
      .filter(Boolean);
  }
  return [];
}

/**
 * Fetches the single canonical list of registered classes from `wsm_virtual_classes`.
 */
export async function fetchCanonicalClasses(): Promise<CanonicalClass[]> {
  try {
    const { data, error } = await supabase
      .from('wsm_virtual_classes')
      .select('id, name, access_code, teacher_email, student_emails')
      .order('name', { ascending: true });

    if (error || !data) return [];

    const seen = new Set<string>();
    const result: CanonicalClass[] = [];

    for (const row of data) {
      const name = String(row?.name || '').trim();
      if (!name) continue;
      const key = normalizeClassKey(name);
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({
        id: String(row.id),
        name,
        access_code: row.access_code || null,
        teacher_email: row.teacher_email ? String(row.teacher_email).toLowerCase().trim() : null,
        student_emails: parseStudentEmailsField(row.student_emails),
      });
    }

    return result.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  } catch (err) {
    console.warn('[fetchCanonicalClasses] Error fetching canonical classes:', err);
    return [];
  }
}

/**
 * Resolves a raw class name to its canonical registered name (if present).
 */
export function resolveCanonicalClassName(
  rawName: string | null | undefined,
  canonicalClasses: CanonicalClass[]
): string {
  const trimmed = String(rawName || '').trim();
  if (!trimmed) return '';
  const targetKey = normalizeClassKey(trimmed);
  const found = canonicalClasses.find((c) => normalizeClassKey(c.name) === targetKey);
  return found ? found.name : trimmed;
}

/**
 * Deduplicates and normalizes a list of class names against the canonical registry.
 */
export function dedupeClassNames(
  names: Array<string | null | undefined>,
  canonicalClasses: CanonicalClass[]
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  for (const raw of names || []) {
    const resolved = resolveCanonicalClassName(raw, canonicalClasses);
    if (!resolved) continue;
    const key = normalizeClassKey(resolved);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(resolved);
  }

  return out;
}

/**
 * Checks whether a class name exists in the canonical registry.
 */
export function isRegisteredCanonicalClass(
  rawName: string | null | undefined,
  canonicalClasses: CanonicalClass[]
): boolean {
  const key = normalizeClassKey(rawName);
  if (!key) return false;
  return canonicalClasses.some((c) => normalizeClassKey(c.name) === key);
}
