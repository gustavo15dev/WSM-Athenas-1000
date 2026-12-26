/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ThumbsUp,
  Megaphone,
  Sparkles,
  Clock,
  AlertTriangle,
  Info,
  Calendar,
  UserX,
  Check
} from 'lucide-react';
import { supabase } from '../supabase';
import { areTurmasMatching } from '../utils/profileDb';
import { matchesStudentTarget, getStudentVirtualClassIdentifiers } from '../utils/targetMatcher';
import { getStudentTeachers } from '../utils/studentTeachers';

interface Announcement {
  id: string;
  title: string;
  content: string;
  category: string;
  teacher_email: string;
  teacher_name: string;
  class_name?: string;
  likes_count: number;
  liked_by: string[];
  created_at: string;
  image_url?: string | null;
  is_teacher_removed?: boolean;
}

interface StudentAnnouncementsProps {
  studentEmail: string;
  studentName?: string;
  studentTurma?: string;
  teachers?: any[];
}

type AnnouncementFilter = 'all' | 'Geral' | 'Urgent' | 'Prova' | 'Evento';

const FILTER_OPTIONS: { id: AnnouncementFilter; label: string }[] = [
  { id: 'all', label: 'Todos' },
  { id: 'Geral', label: 'Comunicados' },
  { id: 'Urgent', label: 'Urgentes' },
  { id: 'Prova', label: 'Provas' },
  { id: 'Evento', label: 'Eventos' }
];

function normalizeCategory(category?: string): 'Geral' | 'Urgent' | 'Prova' | 'Evento' {
  const c = (category || '').toLowerCase().trim();
  if (c === 'urgent' || c === 'urgente') return 'Urgent';
  if (c === 'prova') return 'Prova';
  if (c === 'evento') return 'Evento';
  return 'Geral';
}

export default function StudentAnnouncements({
  studentEmail,
  studentName = 'Aluno',
  studentTurma = '',
  teachers = []
}: StudentAnnouncementsProps) {
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [filteredTeachers, setFilteredTeachers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorStatus, setErrorStatus] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<AnnouncementFilter>('all');

  // Keep track of virtual likes locally
  const [virtualLikes, setVirtualLikes] = useState<{ [key: string]: boolean }>(() => {
    const initial: { [key: string]: boolean } = {};
    teachers.forEach((teacher, index) => {
      const annId = `welcome-ann-${teacher.id || index}`;
      const likedKey = `liked_${annId}_${studentEmail.toLowerCase()}`;
      initial[annId] = localStorage.getItem(likedKey) === 'true';
    });
    return initial;
  });

  const fetchAnnouncements = async () => {
    try {
      // 1. Fetch virtual classes student is enrolled in
      const { data: allVCls } = await supabase
        .from('wsm_virtual_classes')
        .select('*');

      const emailLower = studentEmail.toLowerCase().trim();
      const myVClasses = (allVCls || []).filter((vc: any) => {
        let emails: string[] = [];
        if (Array.isArray(vc.student_emails)) {
          emails = vc.student_emails;
        } else if (typeof vc.student_emails === 'string') {
          try {
            emails = JSON.parse(vc.student_emails);
          } catch {
            emails = vc.student_emails.split(',').map((s: string) => s.trim()).filter(Boolean);
          }
        }
        const inVC = emails.some((e: any) => e && String(e).toLowerCase().trim() === emailLower);
        const matchesCohort = studentTurma ? areTurmasMatching(vc.name, studentTurma) : false;
        return inVC || matchesCohort;
      });

      const allowedTeacherEmails = new Set(
        myVClasses
          .map((vc: any) => (vc.teacher_email || '').toLowerCase().trim())
          .filter(Boolean)
      );

      // Filter teachers list to only those teaching the student's virtual classes or cohort
      const matchedTeachers = (teachers || []).filter((t: any) => {
        if (!t || !t.email) return false;
        const tEmail = t.email.toLowerCase().trim();
        if (allowedTeacherEmails.has(tEmail)) return true;
        if (studentTurma && Array.isArray(t.anos_lecionados) && t.anos_lecionados.some((a: string) => areTurmasMatching(a, studentTurma))) {
          allowedTeacherEmails.add(tEmail);
          return true;
        }
        return false;
      });

      setFilteredTeachers(matchedTeachers);

      const vClassIdentifiers = getStudentVirtualClassIdentifiers(emailLower, allVCls || []);

      // 2. Fetch announcements & JOIN strictly with active enrolled teachers (BUG-04)
      const dbTeacherProfiles = await getStudentTeachers(studentEmail, studentTurma);

      const activeTeacherMap = new Map<string, { id: string; email: string; nome_completo?: string }>();
      (dbTeacherProfiles || []).forEach((t: any) => {
        if (t.email && !t.email.toLowerCase().endsWith('@atenas.com')) {
          activeTeacherMap.set(t.email.toLowerCase().trim(), t);
        }
      });
      (teachers || []).forEach((t: any) => {
        if (t.email && !t.email.toLowerCase().endsWith('@atenas.com')) {
          const cleanEmail = t.email.toLowerCase().trim();
          if (!activeTeacherMap.has(cleanEmail)) {
            activeTeacherMap.set(cleanEmail, { id: t.id, email: t.email, nome_completo: t.nome_completo || t.name });
          }
        }
      });

      const { data, error } = await supabase
        .from('wsm_announcements')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) throw error;
      if (data) {
        // Enriched announcements with active teacher JOIN verification
        const enriched: Announcement[] = (data as any[]).map((ann) => {
          const rawEmail = (ann.teacher_email || '').toLowerCase().trim();
          const activeTeacher = activeTeacherMap.get(rawEmail);

          if (activeTeacher) {
            return {
              ...ann,
              teacher_name: activeTeacher.nome_completo || ann.teacher_name || 'Professor(a)',
              teacher_email: activeTeacher.email,
              is_teacher_removed: false
            };
          } else {
            return {
              ...ann,
              teacher_name: 'Professor removido',
              teacher_email: 'Professor removido',
              is_teacher_removed: true
            };
          }
        });

        // Keep announcements targeted to this student's class, virtual class, email, or teacher
        const allowed = enriched.filter((ann) => {
          const target = ann.class_name;
          const matchesTarget = matchesStudentTarget(target, emailLower, studentTurma, vClassIdentifiers);
          const matchesCohort = studentTurma && target ? areTurmasMatching(target, studentTurma) : false;
          const matchesTeacher = ann.teacher_email && !ann.is_teacher_removed ? allowedTeacherEmails.has(ann.teacher_email.toLowerCase().trim()) : false;
          const isGeneral = !target || ['geral', 'todas', 'toda a escola', 'todos'].includes(target.toLowerCase().trim());

          return matchesTarget || matchesCohort || (matchesTeacher && isGeneral) || isGeneral;
        });
        setAnnouncements(allowed);
      }
    } catch (err: any) {
      console.error('Error fetching announcements:', err);
      setErrorStatus('Não foi possível obter os avisos escolares.');
    } finally {
      setLoading(false);
    }
  };

  // Dynamically compute display announcements
  const displayAnnouncements = useMemo(() => {
    return announcements.length > 0
      ? announcements
      : filteredTeachers.map((teacher, index) => {
          const annId = `welcome-ann-${teacher.id || index}`;
          const isLiked = virtualLikes[annId];
          return {
            id: annId,
            title: `Boas-vindas ao Portal Athenas!`,
            content: `Olá, ${studentName}! Seja muito bem-vindo(a) ao portal de estudos Athenas. Sou seu(sua) professor(a) ${teacher.nome_completo || 'Docente'} da disciplina de ${teacher.materia || 'Biologia'}.\n\nEste é o nosso Mural de Avisos em tempo real. Sempre que eu publicar datas de provas físicas, trabalhos práticos ou recados acadêmicos importantes, eles aparecerão aqui para você curtir e confirmar presença! Se prepare para aprender muito neste ano letivo!`,
            category: 'Geral',
            teacher_email: teacher.email,
            teacher_name: teacher.nome_completo || 'Professor(a)',
            likes_count: isLiked ? 1 : 0,
            liked_by: isLiked ? [studentEmail.toLowerCase()] : [],
            created_at: teacher.created_at || new Date().toISOString()
          } as Announcement;
        });
  }, [announcements, filteredTeachers, virtualLikes, studentName, studentEmail]);

  const visibleAnnouncements = useMemo(() => {
    if (categoryFilter === 'all') return displayAnnouncements;
    return displayAnnouncements.filter((ann) => normalizeCategory(ann.category) === categoryFilter);
  }, [displayAnnouncements, categoryFilter]);

  useEffect(() => {
    fetchAnnouncements();
    const interval = setInterval(fetchAnnouncements, 4000);
    return () => clearInterval(interval);
  }, []);

  const handleToggleLike = async (ann: Announcement) => {
    const emailLower = studentEmail.toLowerCase();

    if (ann.id.startsWith('welcome-ann-')) {
      const likedKey = `liked_${ann.id}_${emailLower}`;
      const hasLiked = virtualLikes[ann.id];
      if (hasLiked) {
        localStorage.removeItem(likedKey);
        setVirtualLikes((prev) => ({ ...prev, [ann.id]: false }));
      } else {
        localStorage.setItem(likedKey, 'true');
        setVirtualLikes((prev) => ({ ...prev, [ann.id]: true }));
      }
      return;
    }

    const likedByArray = ann.liked_by || [];
    const hasLiked = likedByArray.includes(emailLower);

    const updatedLikedBy = hasLiked
      ? likedByArray.filter((e: string) => e !== emailLower)
      : [...likedByArray, emailLower];

    const updatedLikesCount = updatedLikedBy.length;

    setAnnouncements((prev) =>
      prev.map((item) =>
        item.id === ann.id
          ? { ...item, liked_by: updatedLikedBy, likes_count: updatedLikesCount }
          : item
      )
    );

    try {
      const { error } = await supabase
        .from('wsm_announcements')
        .update({
          liked_by: updatedLikedBy,
          likes_count: updatedLikesCount
        })
        .eq('id', ann.id);

      if (error) throw error;
    } catch (err) {
      console.error('Error toggling like:', err);
      fetchAnnouncements();
    }
  };

  const getCategoryTheme = (category: string) => {
    const normalized = normalizeCategory(category);
    switch (normalized) {
      case 'Urgent':
        return {
          bg: 'bg-[rgba(255,69,58,0.16)] border-[rgba(255,69,58,0.28)] text-[#ff6961]',
          icon: <AlertTriangle className="w-3.5 h-3.5" />,
          label: 'Urgente'
        };
      case 'Prova':
        return {
          bg: 'bg-[rgba(255,55,95,0.16)] border-[rgba(255,55,95,0.28)] text-[#ff6482]',
          icon: <Calendar className="w-3.5 h-3.5" />,
          label: 'Prova Presencial'
        };
      case 'Evento':
        return {
          bg: 'bg-[rgba(52,199,89,0.16)] border-[rgba(52,199,89,0.28)] text-[#34c759]',
          icon: <Sparkles className="w-3.5 h-3.5" />,
          label: 'Evento Acadêmico'
        };
      default:
        return {
          bg: 'bg-[rgba(10,132,255,0.16)] border-[rgba(10,132,255,0.26)] text-[#64b5ff]',
          icon: <Info className="w-3.5 h-3.5" />,
          label: 'Geral'
        };
    }
  };

  return (
    <div className="relative max-w-[840px] mx-auto w-full space-y-6 pb-16 font-sans text-[#f5f5f7] animate-fadeIn">
      {/* Subtle Ambient Background Glow */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden -z-10">
        <div className="absolute -top-32 left-1/4 w-[480px] h-[360px] rounded-full bg-[rgba(52,199,89,0.06)] blur-[120px]" />
        <div className="absolute top-1/3 right-1/4 w-[420px] h-[320px] rounded-full bg-[rgba(10,132,255,0.05)] blur-[120px]" />
      </div>

      {/* Header */}
      <header className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pt-1">
        <div className="flex items-start gap-3.5">
          <div className="w-[46px] h-[46px] rounded-[15px] bg-[rgba(52,199,89,0.16)] border border-[rgba(52,199,89,0.24)] text-[#34c759] flex items-center justify-center shrink-0">
            <Megaphone className="w-5 h-5 stroke-[1.9]" />
          </div>
          <div>
            <h1 className="text-[24px] sm:text-[28px] font-bold tracking-[-0.02em] leading-tight text-[#f5f5f7]">
              Quadro de Avisos Escolares
            </h1>
            <p className="text-[13.5px] sm:text-[14px] text-[rgba(235,235,245,0.62)] mt-1 max-w-[560px] leading-relaxed">
              Fique por dentro de todos os anúncios, comunicados urgentes e lembretes feitos diretamente pelos seus professores e coordenação.
            </p>
          </div>
        </div>

        <span className="inline-flex items-center gap-2 self-start shrink-0 px-3 py-1.5 rounded-full bg-white/[0.055] border border-white/[0.06] text-[11.5px] font-medium text-[rgba(235,235,245,0.72)] backdrop-blur-[18px] select-none">
          <span className="w-2 h-2 rounded-full bg-[#34c759] animate-pulse" />
          Atualizado em tempo real
        </span>
      </header>

      {/* Segmented Filter Control */}
      <div className="flex items-center">
        <div
          role="tablist"
          aria-label="Filtrar avisos por categoria"
          className="inline-flex flex-wrap sm:flex-nowrap items-center gap-0.5 p-[3px] rounded-[12px] bg-[rgba(118,118,128,0.24)] border border-white/[0.06] backdrop-blur-[18px] max-w-full"
        >
          {FILTER_OPTIONS.map((opt) => {
            const isActive = categoryFilter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setCategoryFilter(opt.id)}
                className={`px-3.5 py-1.5 rounded-[9px] text-[12.5px] font-medium transition-all cursor-pointer whitespace-nowrap ${
                  isActive
                    ? 'bg-white/[0.16] text-[#f5f5f7] shadow-[0_1px_4px_rgba(0,0,0,0.35)]'
                    : 'text-[rgba(235,235,245,0.6)] hover:text-[#f5f5f7]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Feed Content */}
      {loading && displayAnnouncements.length === 0 ? (
        <div className="flex flex-col items-center justify-center p-12 rounded-[20px] bg-white/[0.055] border border-white/[0.06] backdrop-blur-[18px] min-h-[280px]">
          <div className="w-8 h-8 rounded-full border-2 border-[#34c759]/25 border-t-[#34c759] animate-spin mb-4" />
          <p className="text-[13px] text-[rgba(235,235,245,0.62)]">Carregando avisos do mural acadêmico...</p>
        </div>
      ) : errorStatus ? (
        <div className="p-8 text-center rounded-[20px] bg-[rgba(255,69,58,0.08)] border border-[rgba(255,69,58,0.2)] space-y-3 backdrop-blur-[18px]">
          <div className="w-11 h-11 rounded-[14px] bg-[rgba(255,69,58,0.16)] text-[#ff6961] flex items-center justify-center mx-auto">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <h4 className="text-[15px] font-semibold text-[#f5f5f7]">Erro de Conexão</h4>
          <p className="text-[13px] text-[rgba(235,235,245,0.62)] max-w-sm mx-auto leading-relaxed">
            {errorStatus}
          </p>
        </div>
      ) : visibleAnnouncements.length === 0 ? (
        <div className="flex flex-col items-center justify-center p-12 rounded-[20px] bg-white/[0.055] border border-white/[0.06] backdrop-blur-[18px] text-center min-h-[280px] space-y-3.5">
          <div className="w-12 h-12 rounded-[16px] bg-white/[0.06] border border-white/[0.08] text-[rgba(235,235,245,0.45)] flex items-center justify-center">
            <Megaphone className="w-5 h-5" />
          </div>
          <div>
            <h4 className="text-[15px] font-semibold text-[#f5f5f7]">
              {categoryFilter === 'all' ? 'Mural limpo no momento' : 'Nenhum aviso nesta categoria'}
            </h4>
            <p className="text-[13px] text-[rgba(235,235,245,0.52)] max-w-xs mx-auto mt-1 leading-relaxed">
              {categoryFilter === 'all'
                ? 'Nenhum professor ou administrador publicou avisos recentes para sua turma.'
                : 'Tente selecionar outra categoria acima para visualizar os demais avisos.'}
            </p>
          </div>
          {categoryFilter !== 'all' && (
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className="mt-1 px-4 py-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.08] text-[12.5px] font-medium text-[#f5f5f7] transition-colors cursor-pointer"
            >
              Ver todos os avisos
            </button>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-3.5">
          <AnimatePresence mode="popLayout" initial={false}>
            {visibleAnnouncements.map((ann, index) => {
              const theme = getCategoryTheme(ann.category);
              const isLiked = ann.liked_by?.includes(studentEmail.toLowerCase());

              return (
                <motion.article
                  key={ann.id}
                  layout
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.97 }}
                  transition={{ duration: 0.24, delay: Math.min(index * 0.04, 0.24) }}
                  className="p-5 pb-4 rounded-[20px] bg-white/[0.055] border border-white/[0.06] hover:border-white/[0.12] backdrop-blur-[18px] transition-colors space-y-4"
                >
                  {/* Top Meta Row */}
                  <div className="flex items-center justify-between gap-3">
                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-semibold border ${theme.bg}`}>
                      {theme.icon}
                      <span>{theme.label}</span>
                    </span>

                    <div className="flex items-center gap-1.5 text-[12px] text-[rgba(235,235,245,0.48)] tabular-nums">
                      <Clock className="w-3.5 h-3.5" />
                      <span>
                        {new Date(ann.created_at).toLocaleString('pt-BR', {
                          day: '2-digit',
                          month: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit'
                        })}
                      </span>
                    </div>
                  </div>

                  {/* Body Content */}
                  <div className="space-y-2">
                    <h3 className="text-[17px] font-semibold tracking-[-0.015em] text-[#f5f5f7] leading-snug">
                      {ann.title}
                    </h3>
                    <p className="text-[14px] leading-[1.6] text-[rgba(235,235,245,0.72)] whitespace-pre-wrap break-words">
                      {ann.content}
                    </p>

                    {ann.image_url && (
                      <div
                        className="mt-3 rounded-[14px] overflow-hidden border border-white/[0.08] bg-black/50 relative cursor-zoom-in group"
                        onClick={() => window.dispatchEvent(new CustomEvent('wsm-open-image-fullscreen', { detail: ann.image_url }))}
                        title="Clique para ver em tela cheia"
                      >
                        <img
                          src={ann.image_url}
                          alt="Imagem do aviso"
                          className="w-full max-h-80 object-contain bg-black group-hover:scale-[1.015] transition-transform duration-300"
                        />
                        <div className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                          <span className="text-[12px] font-medium text-white bg-black/75 border border-white/10 px-3 py-1.5 rounded-full backdrop-blur-md">
                            Clique para ampliar
                          </span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Footer: Author + Like Pill */}
                  <div className="pt-3.5 flex items-center justify-between gap-3 border-t border-white/[0.06]">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`w-8 h-8 rounded-full border flex items-center justify-center text-[12px] shrink-0 font-semibold select-none ${
                          ann.is_teacher_removed
                            ? 'bg-white/[0.06] border-white/[0.08] text-[rgba(235,235,245,0.45)]'
                            : 'bg-[rgba(52,199,89,0.16)] border-[rgba(52,199,89,0.28)] text-[#34c759]'
                        }`}
                      >
                        {ann.is_teacher_removed ? (
                          <UserX className="w-3.5 h-3.5" />
                        ) : (
                          ann.teacher_name ? ann.teacher_name[0].toUpperCase() : 'P'
                        )}
                      </div>
                      <div className="min-w-0">
                        <span
                          className={`block text-[13px] font-semibold truncate leading-snug ${
                            ann.is_teacher_removed ? 'text-[rgba(235,235,245,0.5)] italic' : 'text-[#f5f5f7]'
                          }`}
                        >
                          {ann.teacher_name}
                        </span>
                        <span className="block text-[11.5px] text-[rgba(235,235,245,0.42)] truncate">
                          {ann.is_teacher_removed ? 'Conta inativa' : ann.teacher_email}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleToggleLike(ann)}
                      className={`inline-flex items-center gap-2 px-3.5 h-[34px] rounded-full border text-[13px] font-medium transition-all cursor-pointer active:scale-95 select-none shrink-0 ${
                        isLiked
                          ? 'bg-[rgba(52,199,89,0.16)] text-[#34c759] border-[rgba(52,199,89,0.34)]'
                          : 'bg-white/[0.06] text-[rgba(235,235,245,0.72)] border-white/[0.08] hover:bg-white/[0.11] hover:text-[#f5f5f7]'
                      }`}
                    >
                      <ThumbsUp className={`w-3.5 h-3.5 ${isLiked ? 'fill-[#34c759] text-[#34c759]' : ''}`} />
                      <span className="tabular-nums">{ann.likes_count || 0}</span>
                    </button>
                  </div>
                </motion.article>
              );
            })}
          </AnimatePresence>

          <div className="flex items-center justify-center gap-1.5 pt-3 text-[12.5px] text-[rgba(235,235,245,0.38)] select-none">
            <Check className="w-3.5 h-3.5" />
            <span>Você viu todos os avisos</span>
          </div>
        </div>
      )}
    </div>
  );
}
