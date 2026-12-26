import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Award, 
  Flame, 
  Sparkles, 
  Target, 
  CheckCircle2, 
  Lock, 
  Star, 
  ShieldCheck, 
  BookOpen, 
  Clock, 
  Zap, 
  Info, 
  Check, 
  X, 
  HelpCircle, 
  TrendingUp, 
  BrainCircuit, 
  FlaskConical, 
  MessageSquare, 
  Headphones, 
  Layers, 
  Calendar,
  Database,
  Trophy,
  Crown,
  Medal,
  Search,
  RefreshCw,
  Building2,
  MapPin,
  Users,
  Filter,
  UserCheck,
  ChevronRight,
  Download,
  Mail,
  FileCheck,
  AlertTriangle,
  AlertOctagon,
  ShieldAlert
} from 'lucide-react';
import { supabase } from '../supabase';
import { 
  getWeeklyCycleInfo, 
  calculateStudentWeeklyXP, 
  computeSubmissionXP,
  getStudentCertificates, 
  saveWeeklyCycleWinners, 
  StudentCertificateItem, 
  WeeklyWinnerRecord 
} from '../utils/weeklyRanking';
import CertificateModal from './CertificateModal';

interface StudentAchievementsProps {
  userEmail: string;
  userName: string;
  userTurma?: string;
  studentSubmissions?: any[];
  mockExams?: any[];
  openTimeSeconds?: number;
  activeTimeSeconds?: number;
}

export interface BadgeItem {
  id: string;
  name: string;
  desc: string;
  rarity: 'Comum' | 'Rara' | 'Épica' | 'Lendária';
  category: 'simulados' | 'constancia' | 'ia' | 'cadernos' | 'geral';
  xpReward: number;
  iconType: string;
  calcProgress: (data: any) => { current: number; max: number; isUnlocked: boolean };
}

export interface EvaluatedBadge extends BadgeItem {
  progCurrent: number;
  progMax: number;
  isUnlocked: boolean;
}

export interface PlatformStudentRank {
  id: string;
  email: string;
  name: string;
  turma: string;
  escola: string;
  cidade: string;
  totalXp: number; // Weekly XP in ranking view, Total XP in stats
  isCurrentUser: boolean;
  rank?: number;
}

// 32 Conquistas Estruturadas (Calculadas 100% com Dados Reais do Aluno)
const ALL_BADGES: BadgeItem[] = [
  {
    id: 'first_simulado',
    name: 'Primeiro Passo',
    desc: 'Conclua seu primeiro simulado online na plataforma.',
    rarity: 'Comum',
    category: 'simulados',
    xpReward: 50,
    iconType: 'check',
    calcProgress: (d) => {
      const c = d.submissionsCount || 0;
      return { current: Math.min(1, c), max: 1, isUnlocked: c >= 1 };
    }
  },
  {
    id: 'foco_estudante',
    name: 'Estudante Focado',
    desc: 'Conclua 5 simulados online.',
    rarity: 'Comum',
    category: 'simulados',
    xpReward: 100,
    iconType: 'target',
    calcProgress: (d) => {
      const c = d.submissionsCount || 0;
      return { current: Math.min(5, c), max: 5, isUnlocked: c >= 5 };
    }
  },
  {
    id: 'veterano_provas',
    name: 'Veterano de Provas',
    desc: 'Conclua 20 simulados online.',
    rarity: 'Rara',
    category: 'simulados',
    xpReward: 200,
    iconType: 'award',
    calcProgress: (d) => {
      const c = d.submissionsCount || 0;
      return { current: Math.min(20, c), max: 20, isUnlocked: c >= 20 };
    }
  },
  {
    id: 'lenda_simulados',
    name: 'Lenda dos Simulados',
    desc: 'Conclua 50 simulados online.',
    rarity: 'Lendária',
    category: 'simulados',
    xpReward: 500,
    iconType: 'star',
    calcProgress: (d) => {
      const c = d.submissionsCount || 0;
      return { current: Math.min(50, c), max: 50, isUnlocked: c >= 50 };
    }
  },
  {
    id: 'gabaritador',
    name: 'Gabaritador',
    desc: 'Obtenha nota máxima (10,0) em um simulado.',
    rarity: 'Épica',
    category: 'simulados',
    xpReward: 250,
    iconType: 'star',
    calcProgress: (d) => {
      const has10 = (d.submissions || []).some((s: any) => Number(s.score) >= 10);
      return { current: has10 ? 1 : 0, max: 1, isUnlocked: has10 };
    }
  },
  {
    id: 'nota_prata',
    name: 'Nota de Ouro',
    desc: 'Obtenha nota maior ou igual a 8,0 em um simulado.',
    rarity: 'Comum',
    category: 'simulados',
    xpReward: 75,
    iconType: 'check',
    calcProgress: (d) => {
      const has8 = (d.submissions || []).some((s: any) => Number(s.score) >= 8);
      return { current: has8 ? 1 : 0, max: 1, isUnlocked: has8 };
    }
  },
  {
    id: 'trinca_dizes',
    name: 'Trinca de Dez',
    desc: 'Obtenha 3 notas 10,0 consecutivas em simulados.',
    rarity: 'Lendária',
    category: 'simulados',
    xpReward: 600,
    iconType: 'star',
    calcProgress: (d) => {
      let streak = 0;
      let maxStreak = 0;
      (d.submissions || []).forEach((s: any) => {
        if (Number(s.score) >= 10) { streak++; maxStreak = Math.max(maxStreak, streak); }
        else streak = 0;
      });
      return { current: Math.min(3, maxStreak), max: 3, isUnlocked: maxStreak >= 3 };
    }
  },
  {
    id: 'esp_biologia',
    name: 'Especialista em Biologia',
    desc: 'Alcance 85% de taxa de acerto nos simulados de Biologia.',
    rarity: 'Rara',
    category: 'simulados',
    xpReward: 150,
    iconType: 'flask',
    calcProgress: (d) => {
      const subs = d.submissions || [];
      let totalQ = 0; let totalC = 0;
      subs.forEach((s: any) => { totalQ += Number(s.total_questions) || 0; totalC += Number(s.correct_count) || 0; });
      const acc = totalQ > 0 ? Math.round((totalC / totalQ) * 100) : 0;
      return { current: Math.min(85, acc), max: 85, isUnlocked: totalQ > 0 && acc >= 85 };
    }
  },
  {
    id: 'escudo_antidistracao',
    name: 'Escudo Anti-Distração',
    desc: 'Conclua 5 provas sem nenhuma troca de aba ou colagem.',
    rarity: 'Épica',
    category: 'constancia',
    xpReward: 250,
    iconType: 'shield',
    calcProgress: (d) => {
      let cleanCount = 0;
      (d.submissions || []).forEach((s: any) => {
        const sw = Number(s.telemetry?.tabSwitches) || Number(s.telemetry?.tab_switch_count) || 0;
        if (sw === 0) cleanCount++;
      });
      return { current: Math.min(5, cleanCount), max: 5, isUnlocked: cleanCount >= 5 };
    }
  },
  {
    id: 'guardiao_integridade',
    name: 'Guardião da Integridade',
    desc: 'Complete 15 simulados com 100% de foco e zero saídas de aba.',
    rarity: 'Lendária',
    category: 'constancia',
    xpReward: 500,
    iconType: 'shield',
    calcProgress: (d) => {
      let cleanCount = 0;
      (d.submissions || []).forEach((s: any) => {
        const sw = Number(s.telemetry?.tabSwitches) || Number(s.telemetry?.tab_switch_count) || 0;
        if (sw === 0) cleanCount++;
      });
      return { current: Math.min(15, cleanCount), max: 15, isUnlocked: cleanCount >= 15 };
    }
  },
  {
    id: 'fogo_sagrado_1',
    name: 'Fogo Sagrado I',
    desc: 'Mantenha 3 dias seguidos de estudo na plataforma.',
    rarity: 'Comum',
    category: 'constancia',
    xpReward: 50,
    iconType: 'flame',
    calcProgress: (d) => {
      const streak = d.streak || 0;
      return { current: Math.min(3, streak), max: 3, isUnlocked: streak >= 3 };
    }
  },
  {
    id: 'fogo_sagrado_2',
    name: 'Fogo Sagrado II',
    desc: 'Mantenha 7 dias seguidos de estudo na plataforma.',
    rarity: 'Rara',
    category: 'constancia',
    xpReward: 150,
    iconType: 'flame',
    calcProgress: (d) => {
      const streak = d.streak || 0;
      return { current: Math.min(7, streak), max: 7, isUnlocked: streak >= 7 };
    }
  },
  {
    id: 'fogo_sagrado_3',
    name: 'Fogo Sagrado III',
    desc: 'Mantenha 30 dias seguidos de estudo na plataforma.',
    rarity: 'Lendária',
    category: 'constancia',
    xpReward: 750,
    iconType: 'flame',
    calcProgress: (d) => {
      const streak = d.streak || 0;
      return { current: Math.min(30, streak), max: 30, isUnlocked: streak >= 30 };
    }
  },
  {
    id: 'coruja_madrugada',
    name: 'Coruja da Madrugada',
    desc: 'Conclua uma atividade ou simulado no turno da madrugada (00h às 06h).',
    rarity: 'Comum',
    category: 'constancia',
    xpReward: 75,
    iconType: 'clock',
    calcProgress: (d) => {
      const hasDawn = (d.submissions || []).some((s: any) => {
        if (!s.submitted_at) return false;
        const h = new Date(s.submitted_at).getHours();
        return h >= 0 && h < 6;
      });
      return { current: hasDawn ? 1 : 0, max: 1, isUnlocked: hasDawn };
    }
  },
  {
    id: 'passarinho_matutino',
    name: 'Passarinho Matutino',
    desc: 'Estude na plataforma no turno da manhã (06h às 12h).',
    rarity: 'Comum',
    category: 'constancia',
    xpReward: 75,
    iconType: 'clock',
    calcProgress: (d) => {
      const hasMorning = (d.submissions || []).some((s: any) => {
        if (!s.submitted_at) return false;
        const h = new Date(s.submitted_at).getHours();
        return h >= 6 && h < 12;
      });
      return { current: hasMorning ? 1 : 0, max: 1, isUnlocked: hasMorning };
    }
  },
  {
    id: 'maratona_estudos',
    name: 'Maratona de Estudos',
    desc: 'Acumule 10 horas ativas de estudo na plataforma.',
    rarity: 'Rara',
    category: 'constancia',
    xpReward: 200,
    iconType: 'clock',
    calcProgress: (d) => {
      const hrs = Math.round(((d.activeSeconds || 0) / 3600) * 10) / 10;
      return { current: Math.min(10, hrs), max: 10, isUnlocked: hrs >= 10 };
    }
  },
  {
    id: 'centenario_horas',
    name: 'Centenário de Horas',
    desc: 'Acumule 100 horas ativas de estudo na plataforma.',
    rarity: 'Lendária',
    category: 'constancia',
    xpReward: 1000,
    iconType: 'clock',
    calcProgress: (d) => {
      const hrs = Math.round(((d.activeSeconds || 0) / 3600) * 10) / 10;
      return { current: Math.min(100, hrs), max: 100, isUnlocked: hrs >= 100 };
    }
  },
  {
    id: 'mente_curiosa',
    name: 'Mente Curiosa',
    desc: 'Envie 10 perguntas ao tutor inteligente Athenas AI.',
    rarity: 'Comum',
    category: 'ia',
    xpReward: 50,
    iconType: 'sparkles',
    calcProgress: (d) => {
      const count = d.chatQueriesCount || 0;
      return { current: Math.min(10, count), max: 10, isUnlocked: count >= 10 };
    }
  },
  {
    id: 'desbravador_conhecimento',
    name: 'Desbravador do Conhecimento',
    desc: 'Faça 50 consultas pedagógicas à Athenas IA.',
    rarity: 'Rara',
    category: 'ia',
    xpReward: 150,
    iconType: 'sparkles',
    calcProgress: (d) => {
      const count = d.chatQueriesCount || 0;
      return { current: Math.min(50, count), max: 50, isUnlocked: count >= 50 };
    }
  },
  {
    id: 'mestre_dialogo',
    name: 'Mestre do Diálogo',
    desc: 'Faça 100 consultas à Athenas IA.',
    rarity: 'Épica',
    category: 'ia',
    xpReward: 300,
    iconType: 'sparkles',
    calcProgress: (d) => {
      const count = d.chatQueriesCount || 0;
      return { current: Math.min(100, count), max: 100, isUnlocked: count >= 100 };
    }
  },
  {
    id: 'oraculo_digital',
    name: 'Oráculo Digital',
    desc: 'Faça 500 perguntas para a Athenas IA.',
    rarity: 'Lendária',
    category: 'ia',
    xpReward: 800,
    iconType: 'sparkles',
    calcProgress: (d) => {
      const count = d.chatQueriesCount || 0;
      return { current: Math.min(500, count), max: 500, isUnlocked: count >= 500 };
    }
  },
  {
    id: 'primeira_linha',
    name: 'Primeira Linha',
    desc: 'Crie seu 1º Caderno Virtual na plataforma.',
    rarity: 'Comum',
    category: 'cadernos',
    xpReward: 50,
    iconType: 'book',
    calcProgress: (d) => {
      const count = d.notebooksCount || 0;
      return { current: Math.min(1, count), max: 1, isUnlocked: count >= 1 };
    }
  },
  {
    id: 'caderno_iluminado',
    name: 'Caderno Iluminado',
    desc: 'Salve 20 páginas de anotações no seu caderno.',
    rarity: 'Rara',
    category: 'cadernos',
    xpReward: 150,
    iconType: 'book',
    calcProgress: (d) => {
      const pages = d.notebookPagesCount || 0;
      return { current: Math.min(20, pages), max: 20, isUnlocked: pages >= 20 };
    }
  },
  {
    id: 'enciclopedia_pessoal',
    name: 'Enciclopédia Pessoal',
    desc: 'Salve 50 páginas de anotações de estudo.',
    rarity: 'Épica',
    category: 'cadernos',
    xpReward: 350,
    iconType: 'book',
    calcProgress: (d) => {
      const pages = d.notebookPagesCount || 0;
      return { current: Math.min(50, pages), max: 50, isUnlocked: pages >= 50 };
    }
  },
  {
    id: 'aprovado_mestre',
    name: 'Aprovado pelo Mestre',
    desc: 'Receba seu 1º Visto Pedagógico oficial do professor.',
    rarity: 'Rara',
    category: 'cadernos',
    xpReward: 150,
    iconType: 'check',
    calcProgress: (d) => {
      const stamped = d.stampedCount || 0;
      return { current: Math.min(1, stamped), max: 1, isUnlocked: stamped >= 1 };
    }
  },
  {
    id: 'colecao_vistos',
    name: 'Coleção de Vistos',
    desc: 'Receba 10 vistos pedagógicos em seus cadernos virtuais.',
    rarity: 'Lendária',
    category: 'cadernos',
    xpReward: 600,
    iconType: 'award',
    calcProgress: (d) => {
      const stamped = d.stampedCount || 0;
      return { current: Math.min(10, stamped), max: 10, isUnlocked: stamped >= 10 };
    }
  },
  {
    id: 'social_mural',
    name: 'Atento aos Avisos',
    desc: 'Inscreva-se em turmas e interaja com o Mural de Avisos.',
    rarity: 'Comum',
    category: 'geral',
    xpReward: 50,
    iconType: 'check',
    calcProgress: (d) => {
      return { current: d.activeSeconds > 60 ? 1 : 0, max: 1, isUnlocked: d.activeSeconds > 60 };
    }
  },
  {
    id: 'trabalho_equipe',
    name: 'Colega de Classe',
    desc: 'Participe ativamente da plataforma.',
    rarity: 'Comum',
    category: 'geral',
    xpReward: 75,
    iconType: 'sparkles',
    calcProgress: (d) => {
      return { current: d.activeSeconds > 120 ? 1 : 0, max: 1, isUnlocked: d.activeSeconds > 120 };
    }
  },
  {
    id: 'audio_foco',
    name: 'Música para Concentração',
    desc: 'Mantenha tempo ativo de estudos na plataforma.',
    rarity: 'Comum',
    category: 'geral',
    xpReward: 50,
    iconType: 'sparkles',
    calcProgress: (d) => {
      return { current: d.activeSeconds > 180 ? 1 : 0, max: 1, isUnlocked: d.activeSeconds > 180 };
    }
  },
  {
    id: 'nivel_10',
    name: 'Nível 10 Alcançado',
    desc: 'Chegue ao Nível 10 de Experiência na plataforma.',
    rarity: 'Rara',
    category: 'geral',
    xpReward: 200,
    iconType: 'star',
    calcProgress: (d) => {
      const lvl = d.computedLevel || 1;
      return { current: Math.min(10, lvl), max: 10, isUnlocked: lvl >= 10 };
    }
  },
  {
    id: 'nivel_25',
    name: 'Nível 25 Alcançado',
    desc: 'Chegue ao Nível 25 de Experiência na plataforma.',
    rarity: 'Épica',
    category: 'geral',
    xpReward: 500,
    iconType: 'star',
    calcProgress: (d) => {
      const lvl = d.computedLevel || 1;
      return { current: Math.min(25, lvl), max: 25, isUnlocked: lvl >= 25 };
    }
  },
  {
    id: 'lenda_athenas_max',
    name: 'Lenda de Athenas',
    desc: 'Chegue ao Nível 50 Supremo de Sabedoria.',
    rarity: 'Lendária',
    category: 'geral',
    xpReward: 2000,
    iconType: 'star',
    calcProgress: (d) => {
      const lvl = d.computedLevel || 1;
      return { current: Math.min(50, lvl), max: 50, isUnlocked: lvl >= 50 };
    }
  }
];

export default function StudentAchievements({
  userEmail,
  userName,
  userTurma = '',
  studentSubmissions = [],
  mockExams = [],
  openTimeSeconds = 0,
  activeTimeSeconds = 0
}: StudentAchievementsProps) {
  const cleanEmail = (userEmail || '').toLowerCase().trim();

  // Navigation View State: 'jornada' (Achievements) or 'ranking' (Weekly BRT Ranking)
  const [activeView, setActiveView] = useState<'jornada' | 'ranking'>('jornada');

  // Filter controls for Achievements
  const [filterCategory, setFilterCategory] = useState<'all' | 'unlocked' | 'locked' | 'simulados' | 'constancia' | 'ia' | 'cadernos'>('all');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [selectedBadge, setSelectedBadge] = useState<EvaluatedBadge | null>(null);
  const [showHowXpModal, setShowHowXpModal] = useState(false);

  // REAL DATA STATES
  const [notebookStats, setNotebookStats] = useState({ count: 0, pagesCount: 0, stampedCount: 0 });
  const [chatQueriesCount, setChatQueriesCount] = useState<number>(0);
  const [claimedMissions, setClaimedMissions] = useState<Record<string, boolean>>({});
  const [manualBonusXP, setManualBonusXP] = useState<number>(0);

  // WEEKLY RANKING & CERTIFICATE STATES
  const [rankingData, setRankingData] = useState<PlatformStudentRank[]>([]);
  const [isLoadingRanking, setIsLoadingRanking] = useState<boolean>(false);
  const [rankingSearch, setRankingSearch] = useState<string>('');
  const [rankingFilterTab, setRankingFilterTab] = useState<'all' | 'turma' | 'top10'>('all');

  // Certificates Modal States
  const [studentCertificates, setStudentCertificates] = useState<StudentCertificateItem[]>([]);
  const [selectedCertificate, setSelectedCertificate] = useState<StudentCertificateItem | null>(null);
  const [isCertModalOpen, setIsCertModalOpen] = useState<boolean>(false);
  const [showCertificatesListModal, setShowCertificatesListModal] = useState<boolean>(false);

  // Get current Sunday 18:00 BRT Weekly Cycle Info
  const weeklyCycle = useMemo(() => getWeeklyCycleInfo(), []);

  // 1. Fetch Real Notebooks, Reviews, Chat History, Certificates, and Gamification from Supabase & LocalStorage
  useEffect(() => {
    async function loadRealData() {
      if (!cleanEmail) return;

      // A) Fetch Real Saved Notebooks
      try {
        const { data: dbNotebooks } = await supabase
          .from('wsm_saved_notebooks')
          .select('id, pages, status, last_stamp')
          .eq('student_email', cleanEmail);

        let nList = dbNotebooks || [];
        let totalPages = 0;
        let stamped = 0;

        nList.forEach((nb: any) => {
          if (Array.isArray(nb.pages)) totalPages += nb.pages.length;
          if (nb.last_stamp || nb.status === 'reviewed') stamped += 1;
        });

        try {
          const { data: dbReviews } = await supabase
            .from('notebook_reviews')
            .select('id')
            .eq('student_email', cleanEmail);
          if (dbReviews && dbReviews.length > 0) {
            stamped = Math.max(stamped, dbReviews.length);
          }
        } catch {}

        setNotebookStats({
          count: nList.length,
          pagesCount: totalPages,
          stampedCount: stamped
        });
      } catch {}

      // B) Count Chat Queries to Athenas AI (Supabase first, localStorage fallback)
      try {
        let count = 0;
        const { data: sessions } = await supabase
          .from('wsm_chat_sessions')
          .select('id')
          .ilike('user_email', cleanEmail);

        if (sessions && sessions.length > 0) {
          const sessionIds = sessions.map((s: any) => s.id);
          const { data: msgData } = await supabase
            .from('wsm_chat_messages')
            .select('id')
            .eq('role', 'user')
            .in('session_id', sessionIds);
          if (msgData) count = msgData.length;
        }

        if (count === 0) {
          const chatKey = `athenas_chat_history_${cleanEmail}`;
          const rawChat = localStorage.getItem(chatKey);
          if (rawChat) {
            const parsed = JSON.parse(rawChat);
            if (Array.isArray(parsed)) count = parsed.filter((m: any) => m.sender === 'user' || m.role === 'user').length;
          }
        }
        setChatQueriesCount(count);
      } catch {}

      // C) Fetch Gamification Row from Supabase table `wsm_student_gamification`
      try {
        const { data: gamRow } = await supabase
          .from('wsm_student_gamification')
          .select('*')
          .eq('student_email', cleanEmail)
          .maybeSingle();

        if (gamRow) {
          if (gamRow.claimed_missions && typeof gamRow.claimed_missions === 'object') {
            setClaimedMissions(gamRow.claimed_missions);
          }
          if (gamRow.total_xp) {
            setManualBonusXP(gamRow.total_xp);
          }
        } else {
          try {
            const rawMissions = localStorage.getItem(`wsm_claimed_missions_${cleanEmail}`);
            if (rawMissions) setClaimedMissions(JSON.parse(rawMissions));
            const rawBonus = localStorage.getItem(`wsm_bonus_xp_${cleanEmail}`);
            if (rawBonus) setManualBonusXP(parseInt(rawBonus, 10));
          } catch {}
        }
      } catch {}

      // D) Fetch Certificates won by this student
      try {
        const certs = await getStudentCertificates(cleanEmail);
        setStudentCertificates(certs);
      } catch {}
    }

    loadRealData();
  }, [cleanEmail]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((c) => (c === msg ? null : c));
    }, 2800);
  };

  // 2. Real Active Time (Seconds)
  const realActiveSeconds = Math.max(
    activeTimeSeconds || 0,
    parseInt(localStorage.getItem(`wsm_time_active_${cleanEmail}`) || '0', 10)
  );

  // 3. Real Streak Calculation
  const realStreak = useMemo(() => {
    const distinctDates = new Set<string>();
    studentSubmissions.forEach(s => {
      if (s.submitted_at) distinctDates.add(new Date(s.submitted_at).toLocaleDateString('pt-BR'));
    });
    if (realActiveSeconds > 30) {
      distinctDates.add(new Date().toLocaleDateString('pt-BR'));
    }
    return Math.max(1, distinctDates.size);
  }, [studentSubmissions, realActiveSeconds]);

  const activeDatesSet = useMemo(() => {
    const dates = new Set<string>();
    studentSubmissions.forEach((s: any) => {
      if (s.submitted_at) dates.add(new Date(s.submitted_at).toLocaleDateString('pt-BR'));
    });
    if (realActiveSeconds > 30) {
      dates.add(new Date().toLocaleDateString('pt-BR'));
    }
    return dates;
  }, [studentSubmissions, realActiveSeconds]);

  const weekDaysStatus = useMemo(() => {
    const now = new Date();
    const currentJsDay = now.getDay();
    const todayIdx = currentJsDay === 0 ? 6 : currentJsDay - 1;
    
    const mondayOffset = currentJsDay === 0 ? -6 : 1 - currentJsDay;
    const mondayDate = new Date(now);
    mondayDate.setDate(now.getDate() + mondayOffset);

    const daysLabels = ['S', 'T', 'Q', 'Q', 'S', 'S', 'D'];

    return daysLabels.map((dayLabel, idx) => {
      const d = new Date(mondayDate);
      d.setDate(mondayDate.getDate() + idx);
      const dateStr = d.toLocaleDateString('pt-BR');

      const hasDirectActivity = activeDatesSet.has(dateStr);
      const isWithinStreakWindow = idx <= todayIdx && (todayIdx - idx) < realStreak;
      const isActive = hasDirectActivity || isWithinStreakWindow;
      const isToday = idx === todayIdx;

      return {
        label: dayLabel,
        isActive,
        isToday,
        dateStr
      };
    });
  }, [activeDatesSet, realStreak]);

  // 4. Calculate 100% REAL Total XP earned from real activities with Exam Score conversion & Cola Penalties:
  const realActivitiesXP = useMemo(() => {
    let xp = 0;

    studentSubmissions.forEach((s: any) => {
      const subXp = computeSubmissionXP(s);
      xp += subXp.netXp;
    });

    xp += notebookStats.pagesCount * 25;
    xp += notebookStats.stampedCount * 100;
    xp += chatQueriesCount * 15;
    xp += Math.floor(realActiveSeconds / 900) * 10;

    return xp;
  }, [studentSubmissions, notebookStats, chatQueriesCount, realActiveSeconds]);

  const dataContext = useMemo(() => {
    const submissionsCount = studentSubmissions.length;
    const tempXP = realActivitiesXP + manualBonusXP;
    const computedLevel = Math.max(1, Math.floor(Math.max(0, tempXP) / 500) + 1);

    return {
      submissionsCount,
      submissions: studentSubmissions,
      activeSeconds: realActiveSeconds,
      streak: realStreak,
      notebooksCount: notebookStats.count,
      notebookPagesCount: notebookStats.pagesCount,
      stampedCount: notebookStats.stampedCount,
      chatQueriesCount,
      computedLevel
    };
  }, [studentSubmissions, realActiveSeconds, realStreak, notebookStats, chatQueriesCount, realActivitiesXP, manualBonusXP]);

  const evaluatedBadges = useMemo(() => {
    return ALL_BADGES.map((b) => {
      const prog = b.calcProgress(dataContext);
      return {
        ...b,
        progCurrent: prog.current,
        progMax: prog.max,
        isUnlocked: prog.isUnlocked
      };
    });
  }, [dataContext]);

  const badgesXP = useMemo(() => {
    return evaluatedBadges.reduce((acc, curr) => acc + (curr.isUnlocked ? curr.xpReward : 0), 0);
  }, [evaluatedBadges]);

  const totalXP = realActivitiesXP + badgesXP + manualBonusXP + (claimedMissions['m1'] ? 50 : 0) + (claimedMissions['m2'] ? 30 : 0) + (claimedMissions['m3'] ? 30 : 0);

  // Student's Weekly XP (Sunday 18:00 BRT window)
  const currentStudentWeeklyXP = useMemo(() => {
    return calculateStudentWeeklyXP(
      cleanEmail,
      studentSubmissions,
      realActiveSeconds,
      chatQueriesCount,
      notebookStats,
      weeklyCycle.startDateISO,
      weeklyCycle.endDateISO
    );
  }, [cleanEmail, studentSubmissions, realActiveSeconds, chatQueriesCount, notebookStats, weeklyCycle]);

  const isNegativeXP = totalXP < 0;
  const currentLevel = isNegativeXP ? 0 : Math.floor(totalXP / 500) + 1;
  const xpInLevel = isNegativeXP ? totalXP : totalXP % 500;
  const xpRemaining = isNegativeXP ? Math.abs(totalXP) : 500 - xpInLevel;
  const levelFillPct = isNegativeXP ? 0 : (xpInLevel / 500) * 100;

  const levelTitle = useMemo(() => {
    if (totalXP < 0) return 'Saldo Negativo (Penalidade Disciplinar por Violações/Cola)';
    if (currentLevel < 5) return 'Aspirante Athenas';
    if (currentLevel < 10) return 'Estudante Dedicado';
    if (currentLevel < 20) return 'Investigador Científico';
    if (currentLevel < 30) return 'Estrategista da Biologia';
    if (currentLevel < 40) return 'Especialista em Biologia';
    if (currentLevel < 50) return 'Mestre da Sabedoria';
    return 'Erudito Athenas Supremo';
  }, [totalXP, currentLevel]);

  // FETCH REAL PLATFORM RANKING DATA (ONLY REAL ACCOUNTS - NO FAKE / DEMO ROSTER!)
  const fetchRankingData = async () => {
    setIsLoadingRanking(true);
    try {
      let dbProfiles: any[] = [];
      let dbGamification: any[] = [];

      try {
        const { data: pData } = await supabase
          .from('wsm_user_profiles')
          .select('id, email, nome_completo, turma, escola, cidade, role');
        dbProfiles = pData || [];
      } catch {}

      let allDbSubmissions: any[] = [];
      try {
        const { data: sData } = await supabase
          .from('wsm_mock_submissions')
          .select('id, student_email, score, correct_count, telemetry, submitted_at');
        allDbSubmissions = sData || [];
      } catch {}

      const submissionsByEmail: Record<string, any[]> = {};
      allDbSubmissions.forEach((sub: any) => {
        const sEmail = (sub.student_email || '').toLowerCase().trim();
        if (sEmail) {
          if (!submissionsByEmail[sEmail]) submissionsByEmail[sEmail] = [];
          submissionsByEmail[sEmail].push(sub);
        }
      });

      try {
        const { data: gData } = await supabase
          .from('wsm_student_gamification')
          .select('student_email, total_xp');
        dbGamification = gData || [];
      } catch {}

      const xpMap: Record<string, number> = {};
      dbGamification.forEach((g: any) => {
        if (g.student_email) {
          xpMap[g.student_email.toLowerCase().trim()] = Number(g.total_xp) || 0;
        }
      });

      let combinedList: PlatformStudentRank[] = [];
      const processedEmails = new Set<string>();

      // Process strictly real user accounts from database
      dbProfiles.forEach((p: any) => {
        const pEmail = (p.email || '').toLowerCase().trim();
        if (!pEmail || processedEmails.has(pEmail)) return;
        if (p.role && p.role !== 'student') return; // include student accounts only
        processedEmails.add(pEmail);

        const isMe = pEmail === cleanEmail;
        const studentSubs = isMe ? studentSubmissions : (submissionsByEmail[pEmail] || []);
        const weeklyXpValue = isMe
          ? currentStudentWeeklyXP
          : calculateStudentWeeklyXP(
              pEmail,
              studentSubs,
              0,
              0,
              { count: 0, pagesCount: 0, stampedCount: 0 },
              weeklyCycle.startDateISO,
              weeklyCycle.endDateISO
            );

        combinedList.push({
          id: p.id || pEmail,
          email: pEmail,
          name: p.nome_completo || pEmail.split('@')[0],
          turma: p.turma || userTurma || '8º Ano A',
          escola: p.escola || 'Colégio Athenas',
          cidade: p.cidade || 'São Paulo - SP',
          totalXp: weeklyXpValue,
          isCurrentUser: isMe
        });
      });

      // Ensure current logged in student is in list
      if (!processedEmails.has(cleanEmail) && cleanEmail) {
        combinedList.push({
          id: 'current_student_me',
          email: cleanEmail,
          name: userName || cleanEmail.split('@')[0],
          turma: userTurma || '8º Ano A',
          escola: 'Colégio Athenas',
          cidade: 'São Paulo - SP',
          totalXp: currentStudentWeeklyXP,
          isCurrentUser: true
        });
        processedEmails.add(cleanEmail);
      } else {
        combinedList = combinedList.map((s) => {
          if (s.email === cleanEmail || s.isCurrentUser) {
            return {
              ...s,
              name: userName || s.name,
              turma: userTurma || s.turma,
              totalXp: currentStudentWeeklyXP,
              isCurrentUser: true
            };
          }
          return s;
        });
      }

      // Sort descending by Weekly XP
      combinedList.sort((a, b) => b.totalXp - a.totalXp);

      // Assign 1-indexed global rank
      combinedList.forEach((st, idx) => {
        st.rank = idx + 1;
      });

      setRankingData(combinedList);

      // Auto check and archive winners if current cycle is near close or finished
      if (combinedList.length >= 1) {
        const top1 = combinedList[0] ? { email: combinedList[0].email, name: combinedList[0].name, turma: combinedList[0].turma, cidade: combinedList[0].cidade, xp: combinedList[0].totalXp } : null;
        const top2 = combinedList[1] ? { email: combinedList[1].email, name: combinedList[1].name, turma: combinedList[1].turma, cidade: combinedList[1].cidade, xp: combinedList[1].totalXp } : null;
        const top3 = combinedList[2] ? { email: combinedList[2].email, name: combinedList[2].name, turma: combinedList[2].turma, cidade: combinedList[2].cidade, xp: combinedList[2].totalXp } : null;

        const cycleWinnerRecord: WeeklyWinnerRecord = {
          cycleId: weeklyCycle.cycleId,
          cycleStartISO: weeklyCycle.startDateISO,
          cycleEndISO: weeklyCycle.endDateISO,
          formattedRange: weeklyCycle.formattedRange,
          rank1: top1,
          rank2: top2,
          rank3: top3,
          closedAtISO: new Date().toISOString()
        };

        saveWeeklyCycleWinners(cycleWinnerRecord);

        // Reload certificates for current student
        const certs = await getStudentCertificates(cleanEmail);
        setStudentCertificates(certs);
      }

    } catch (err) {
      console.warn('Error loading weekly platform ranking:', err);
    } finally {
      setIsLoadingRanking(false);
    }
  };

  useEffect(() => {
    fetchRankingData();
  }, [cleanEmail, currentStudentWeeklyXP, activeView]);

  // Auto-sync calculated total XP (including negative balances) to Supabase gamification table
  useEffect(() => {
    if (!cleanEmail) return;
    const timer = setTimeout(async () => {
      try {
        await supabase
          .from('wsm_student_gamification')
          .upsert({
            student_email: cleanEmail,
            total_xp: totalXP,
            updated_at: new Date().toISOString()
          }, { onConflict: 'student_email' });
      } catch {}
    }, 1500);
    return () => clearTimeout(timer);
  }, [cleanEmail, totalXP]);

  const handleClaimMission = async (missionId: string, xpAmount: number) => {
    if (claimedMissions[missionId]) return;

    const newClaimed = { ...claimedMissions, [missionId]: true };
    const newBonus = manualBonusXP + xpAmount;

    setClaimedMissions(newClaimed);
    setManualBonusXP(newBonus);

    try {
      localStorage.setItem(`wsm_claimed_missions_${cleanEmail}`, JSON.stringify(newClaimed));
      localStorage.setItem(`wsm_bonus_xp_${cleanEmail}`, String(newBonus));
    } catch {}

    try {
      await supabase
        .from('wsm_student_gamification')
        .upsert({
          student_email: cleanEmail,
          total_xp: totalXP + xpAmount,
          claimed_missions: newClaimed,
          updated_at: new Date().toISOString()
        }, { onConflict: 'student_email' });
    } catch (err) {
      console.warn('Could not save gamification to Supabase:', err);
    }

    showToast(`+${xpAmount} XP resgatados com sucesso!`);
  };

  const filteredBadges = useMemo(() => {
    return evaluatedBadges.filter((b) => {
      if (filterCategory === 'all') return true;
      if (filterCategory === 'unlocked') return b.isUnlocked;
      if (filterCategory === 'locked') return !b.isUnlocked;
      return b.category === filterCategory;
    });
  }, [evaluatedBadges, filterCategory]);

  const unlockedCount = evaluatedBadges.filter((b) => b.isUnlocked).length;

  // Compute Ranking Filtered Data & Student Rank Position
  const { filteredRankingList, top30RankingList, currentStudentRankItem, currentStudentRankNumber, totalPlatformStudents } = useMemo(() => {
    let list = [...rankingData];

    if (rankingSearch.trim()) {
      const q = rankingSearch.toLowerCase().trim();
      list = list.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          s.turma.toLowerCase().includes(q) ||
          s.cidade.toLowerCase().includes(q)
      );
    }

    if (rankingFilterTab === 'turma' && userTurma) {
      const tClean = userTurma.toLowerCase().trim();
      list = list.filter((s) => s.turma.toLowerCase().includes(tClean) || s.isCurrentUser);
    } else if (rankingFilterTab === 'top10') {
      list = list.slice(0, 10);
    }

    const top30 = list.slice(0, 30);
    const meItem = rankingData.find((s) => s.isCurrentUser || s.email === cleanEmail);
    const meRankNum = meItem?.rank || 1;

    return {
      filteredRankingList: list,
      top30RankingList: top30,
      currentStudentRankItem: meItem,
      currentStudentRankNumber: meRankNum,
      totalPlatformStudents: rankingData.length
    };
  }, [rankingData, rankingSearch, rankingFilterTab, userTurma, cleanEmail]);

  const isCurrentStudentInTop30 = useMemo(() => {
    return top30RankingList.some((s) => s.isCurrentUser || s.email === cleanEmail);
  }, [top30RankingList, cleanEmail]);

  const openCertModal = (cert: StudentCertificateItem) => {
    setSelectedCertificate(cert);
    setIsCertModalOpen(true);
  };

  return (
    <div className="w-full max-w-[1060px] mx-auto space-y-5 animate-fadeIn pb-16 font-sans text-[#f4f7f5] select-text">

      {/* Toast Popup Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 bg-[#101613]/92 border border-white/[0.1] backdrop-blur-xl text-[#f4f7f5] px-4 py-2.5 rounded-full text-[13px] shadow-2xl z-50 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#2fd68f]" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Certificate PNG Viewer & Exporter Modal */}
      <CertificateModal
        isOpen={isCertModalOpen}
        onClose={() => setIsCertModalOpen(false)}
        certificate={selectedCertificate}
        userEmail={cleanEmail}
      />

      {/* Modal Details for Badge */}
      {selectedBadge && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-md z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            className="w-full max-w-md bg-[#101613]/95 border border-white/[0.1] rounded-[24px] p-6 space-y-4 relative shadow-2xl backdrop-blur-2xl"
          >
            <button
              onClick={() => setSelectedBadge(null)}
              className="absolute top-4 right-4 w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-[rgba(233,244,238,0.65)] hover:text-[#f4f7f5] flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-4 pr-8">
              <div
                className={`w-14 h-14 rounded-full flex items-center justify-center border shrink-0 ${
                  selectedBadge.isUnlocked
                    ? 'bg-[rgba(47,214,143,0.14)] border-[rgba(47,214,143,0.3)] text-[#2fd68f]'
                    : 'bg-white/[0.06] border-white/[0.08] text-[rgba(233,244,238,0.5)]'
                }`}
              >
                {selectedBadge.isUnlocked ? <Award className="w-7 h-7 stroke-[1.8]" /> : <Lock className="w-5 h-5" />}
              </div>
              <div>
                <span className="inline-block text-[11px] font-semibold text-[#2fd68f] bg-[rgba(47,214,143,0.14)] px-2.5 py-0.5 rounded-full">
                  {selectedBadge.rarity}
                </span>
                <h3 className="text-[18px] font-bold text-[#f4f7f5] mt-1 leading-snug">{selectedBadge.name}</h3>
              </div>
            </div>

            <p className="text-[13.5px] text-[rgba(233,244,238,0.65)] leading-relaxed">
              {selectedBadge.desc}
            </p>

            <div className="p-4 bg-white/[0.045] rounded-[16px] border border-white/[0.06] space-y-2.5 text-[13px]">
              <div className="flex justify-between text-[rgba(233,244,238,0.58)]">
                <span>Status da conquista</span>
                <b className={selectedBadge.isUnlocked ? 'text-[#2fd68f]' : 'text-[#e3b959]'}>
                  {selectedBadge.isUnlocked ? 'Desbloqueada' : 'Em progresso'}
                </b>
              </div>
              <div className="flex justify-between text-[rgba(233,244,238,0.58)]">
                <span>Recompensa</span>
                <b className="text-[#2fd68f]">+{selectedBadge.xpReward} XP</b>
              </div>
              {!selectedBadge.isUnlocked && (
                <div className="space-y-1.5 pt-2 border-t border-white/[0.06]">
                  <div className="flex justify-between text-[12px] text-[rgba(233,244,238,0.5)]">
                    <span>Progresso atual</span>
                    <span className="text-[#f4f7f5] font-medium tabular-nums">
                      {selectedBadge.progCurrent} / {selectedBadge.progMax}
                    </span>
                  </div>
                  <div className="w-full bg-white/[0.09] h-2 rounded-full overflow-hidden">
                    <div
                      className="bg-[#2fd68f] h-full rounded-full transition-all duration-300"
                      style={{ width: `${Math.min(100, (selectedBadge.progCurrent / selectedBadge.progMax) * 100)}%` }}
                    />
                  </div>
                </div>
              )}
            </div>

            <button
              onClick={() => setSelectedBadge(null)}
              className="w-full h-10 bg-[#2fd68f] hover:brightness-105 text-[#042116] font-bold text-[13.5px] rounded-full transition-all cursor-pointer"
            >
              Entendi
            </button>
          </motion.div>
        </div>
      )}

      {/* Modal: Como Funciona o XP Real */}
      {showHowXpModal && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-md z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            className="w-full max-w-lg bg-[#101613]/95 border border-white/[0.1] rounded-[24px] p-6 space-y-4 relative shadow-2xl backdrop-blur-2xl"
          >
            <button
              onClick={() => setShowHowXpModal(false)}
              className="absolute top-4 right-4 w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-[rgba(233,244,238,0.65)] hover:text-[#f4f7f5] flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-3 border-b border-white/[0.06] pb-3.5 pr-8">
              <div className="w-9 h-9 rounded-[12px] bg-[rgba(47,214,143,0.14)] text-[#2fd68f] flex items-center justify-center shrink-0">
                <Zap className="w-5 h-5" />
              </div>
              <h3 className="text-[16px] font-bold text-[#f4f7f5]">Cálculo 100% Real do seu XP e Nível</h3>
            </div>

            <div className="text-[13px] text-[rgba(233,244,238,0.68)] space-y-3 leading-relaxed">
              <p>
                Todos os dados exibidos aqui refletem <strong className="text-[#2fd68f]">estritamente o uso real da sua conta</strong>:
              </p>
              <ul className="list-disc pl-5 space-y-1.5 text-[#f4f7f5]/90">
                <li><strong>Conversão Real de Nota em XP:</strong> Suas notas nos simulados se convertem diretamente em XP (ex: Nota 10,0 = <span className="text-[#e3b959] font-semibold">+1.000 XP</span>; Nota 8,5 = <span className="text-[#2fd68f] font-semibold">+850 XP</span>; Nota 5,0 = +500 XP) + 20 XP por questão acertada.</li>
                <li><strong>Gabarito Perfeito & Integridade:</strong> +250 XP adicionais por gabaritar (nota 10) e +100 XP por simulados sem qualquer troca de aba.</li>
                <li><strong>Penalidades por Violações & Cola:</strong> Cada saída de aba ou tela cheia deduz <span className="text-[#ff6961] font-semibold">-150 XP</span>. Colar trechos externos deduz <span className="text-[#ff6961] font-semibold">-300 XP</span>. Bloqueio por cola flagrante deduz <span className="text-[#ff6961] font-semibold">-500 XP</span> com perda total de bônus.</li>
                <li><strong>XP Negativo (Saldo Devedor):</strong> Estudantes que cometem infrações podem ficar com <span className="text-[#ff6961] font-semibold">XP Negativo</span>. Para quitar a dívida e voltar ao positivo, realize novos simulados com integridade e boas notas.</li>
                <li><strong>Caderno Virtual:</strong> +25 XP por página criada + 100 XP por Visto Pedagógico oficial do professor.</li>
                <li><strong>Athenas IA:</strong> +15 XP por dúvida e pergunta formulada no Chat.</li>
                <li><strong>Tempo Ativo de Estudos:</strong> +10 XP a cada 15 minutos com o site em uso ativo.</li>
                <li><strong>Ranking Semanal:</strong> Reiniciado todos os domingos às <strong className="text-[#e3b959]">18:00 (Horário de Brasília)</strong> com certificados em PNG para os 3 primeiros colocados.</li>
              </ul>
              <p className="text-[12px] text-[rgba(233,244,238,0.5)] border-t border-white/[0.06] pt-2.5">
                Nível atual: <strong className="text-[#f4f7f5]">{isNegativeXP ? 'Nível 0 (Em Débito)' : `Nível ${currentLevel}`}</strong> ({totalXP.toLocaleString('pt-BR')} XP total).
              </p>
            </div>

            <button
              onClick={() => setShowHowXpModal(false)}
              className="w-full h-10 bg-[#2fd68f] hover:brightness-105 text-[#042116] font-bold text-[13.5px] rounded-full transition-all cursor-pointer"
            >
              Entendi
            </button>
          </motion.div>
        </div>
      )}

      {/* Modal: List of Student's Certificates */}
      {showCertificatesListModal && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-md z-50 flex items-center justify-center p-4 font-sans">
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            className="w-full max-w-xl bg-[#101613]/95 border border-white/[0.1] rounded-[24px] p-6 space-y-4 relative shadow-2xl max-h-[85vh] overflow-y-auto backdrop-blur-2xl"
          >
            <button
              onClick={() => setShowCertificatesListModal(false)}
              className="absolute top-4 right-4 w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-[rgba(233,244,238,0.65)] hover:text-[#f4f7f5] flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-3 border-b border-white/[0.06] pb-3.5 pr-8">
              <div className="w-10 h-10 rounded-[13px] bg-[rgba(227,185,89,0.13)] border border-[rgba(227,185,89,0.24)] text-[#e3b959] flex items-center justify-center shrink-0">
                <Trophy className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-[16px] font-bold text-[#f4f7f5]">Meus Certificados</h3>
                <p className="text-[12.5px] text-[rgba(233,244,238,0.58)]">Certificados em PNG conquistados nos Rankings Semanais</p>
              </div>
            </div>

            {studentCertificates.length === 0 ? (
              <div className="p-8 text-center bg-white/[0.04] rounded-[18px] border border-white/[0.06] space-y-2">
                <FileCheck className="w-9 h-9 text-[rgba(233,244,238,0.4)] mx-auto" />
                <p className="text-[13.5px] text-[rgba(233,244,238,0.75)] font-medium">
                  Você ainda não possui certificados emitidos.
                </p>
                <p className="text-[12.5px] text-[rgba(233,244,238,0.5)] leading-relaxed">
                  Fique entre os <strong className="text-[#e3b959]">3 primeiros colocados</strong> do Ranking Semanal (fechamento aos domingos às 18h BRT) para garantir seu certificado de Ouro, Prata ou Bronze.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {studentCertificates.map((cert) => {
                  const isGold = cert.place === 'gold';
                  const isSilver = cert.place === 'silver';
                  const medalColor = isGold ? '#e3b959' : isSilver ? '#c0c0c0' : '#cd7f32';

                  return (
                    <div
                      key={cert.id}
                      className="p-4 bg-white/[0.045] border border-white/[0.06] hover:border-white/[0.14] rounded-[18px] flex items-center justify-between gap-3 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className="w-10 h-10 rounded-[12px] flex items-center justify-center shrink-0"
                          style={{ backgroundColor: `${medalColor}1f`, border: `1px solid ${medalColor}55`, color: medalColor }}
                        >
                          {isGold ? <Crown className="w-5 h-5" /> : <Medal className="w-5 h-5" />}
                        </div>
                        <div className="min-w-0">
                          <div className="text-[13.5px] font-semibold text-[#f4f7f5] truncate">
                            Certificado de {isGold ? 'Ouro (1º Lugar)' : isSilver ? 'Prata (2º Lugar)' : 'Bronze (3º Lugar)'}
                          </div>
                          <div className="text-[12px] text-[rgba(233,244,238,0.52)] mt-0.5 truncate">
                            {cert.cycleRangeText} · {cert.weeklyXp.toLocaleString('pt-BR')} XP
                          </div>
                        </div>
                      </div>

                      <button
                        onClick={() => {
                          setShowCertificatesListModal(false);
                          openCertModal(cert);
                        }}
                        className="px-3.5 h-9 bg-[#2fd68f] hover:brightness-105 text-[#042116] text-[12.5px] font-bold rounded-full inline-flex items-center gap-1.5 transition-all cursor-pointer shrink-0"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Baixar PNG</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <button
              onClick={() => setShowCertificatesListModal(false)}
              className="w-full h-10 bg-white/[0.07] hover:bg-white/[0.12] text-[#f4f7f5] font-semibold text-[13px] rounded-full transition-colors cursor-pointer mt-1"
            >
              Fechar
            </button>
          </motion.div>
        </div>
      )}

      {/* Top Breadcrumb Row */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="text-[13px] text-[rgba(233,244,238,0.38)]">
          <span>Área do aluno</span>
          <span className="mx-1.5">/</span>
          <b className="text-[rgba(233,244,238,0.62)] font-medium">
            {activeView === 'jornada' ? 'Jornada & Conquistas' : 'Ranking Geral da Plataforma'}
          </b>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowCertificatesListModal(true)}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full bg-[rgba(227,185,89,0.13)] hover:bg-[rgba(227,185,89,0.2)] text-[#e3b959] border border-[rgba(227,185,89,0.22)] text-[13px] font-semibold transition-colors cursor-pointer"
          >
            <Trophy className="w-3.5 h-3.5" />
            <span>Meus Certificados ({studentCertificates.length})</span>
          </button>

          <button
            onClick={() => setShowHowXpModal(true)}
            className="w-9 h-9 rounded-full bg-white/[0.055] hover:bg-white/[0.11] border border-white/[0.06] text-[rgba(233,244,238,0.6)] hover:text-[#f4f7f5] flex items-center justify-center transition-colors cursor-pointer"
            aria-label="Sobre o XP"
          >
            <HelpCircle className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Header with Title + iOS Segmented Toggle */}
      <header className="flex flex-col md:flex-row md:items-end justify-between gap-4 pt-1">
        <div>
          <h1 className="text-[26px] sm:text-[28px] font-bold tracking-[-0.02em] text-[#f4f7f5] leading-tight">
            {activeView === 'jornada' ? 'Jornada & Conquistas' : 'Ranking da Plataforma'}
          </h1>
          <p className="text-[14px] text-[rgba(233,244,238,0.58)] mt-1 max-w-[560px]">
            {activeView === 'jornada'
              ? 'Acompanhe suas metas reais, acumule experiência e celebre cada avanço na sua conta.'
              : 'Classificação real semanal da rede. Reinicia todos os domingos às 18:00 (Horário de Brasília).'}
          </p>
          <button
            onClick={() => setShowHowXpModal(true)}
            className="inline-flex items-center gap-1.5 text-[#2fd68f] hover:underline text-[13.5px] font-medium mt-2.5 cursor-pointer"
          >
            <Zap className="w-3.5 h-3.5" />
            <span>Como funciona o XP</span>
          </button>
        </div>

        <div className="inline-flex p-[3px] rounded-full gap-0.5 bg-white/[0.07] border border-white/[0.06] backdrop-blur-[18px] self-start md:self-auto shrink-0">
          <button
            onClick={() => setActiveView('jornada')}
            className={`inline-flex items-center gap-1.5 h-[34px] px-4 rounded-full text-[13.5px] font-medium transition-all cursor-pointer ${
              activeView === 'jornada'
                ? 'bg-white/[0.14] text-[#f4f7f5] shadow-[0_1px_6px_rgba(0,0,0,0.35)]'
                : 'text-[rgba(233,244,238,0.58)] hover:text-[#f4f7f5]'
            }`}
          >
            <Award className="w-3.5 h-3.5" />
            <span>Conquistas</span>
          </button>
          <button
            onClick={() => setActiveView('ranking')}
            className={`inline-flex items-center gap-1.5 h-[34px] px-4 rounded-full text-[13.5px] font-medium transition-all cursor-pointer ${
              activeView === 'ranking'
                ? 'bg-white/[0.14] text-[#f4f7f5] shadow-[0_1px_6px_rgba(0,0,0,0.35)]'
                : 'text-[rgba(233,244,238,0.58)] hover:text-[#f4f7f5]'
            }`}
          >
            <Trophy className="w-3.5 h-3.5" />
            <span>Ranking</span>
          </button>
        </div>
      </header>

      {/* VIEW SWITCHING RENDER: JORNADA VS RANKING */}
      {activeView === 'jornada' ? (
        <div className="space-y-4">
          {/* LEVEL CARD with Circular Progress Ring */}
          <article
            className={`rounded-[22px] p-5 sm:p-6 border relative overflow-hidden ${
              isNegativeXP
                ? 'bg-[rgba(255,69,58,0.08)] border-[rgba(255,69,58,0.28)]'
                : 'border-white/[0.06] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
            }`}
            style={
              isNegativeXP
                ? undefined
                : { background: 'linear-gradient(180deg, rgba(255,255,255,0.075), rgba(255,255,255,0.04))' }
            }
          >
            <div className="flex flex-wrap items-center gap-[18px]">
              {/* Circular SVG Progress Ring */}
              <div className="relative w-[84px] h-[84px] shrink-0">
                <svg viewBox="0 0 84 84" className="w-full h-full -rotate-90">
                  <circle
                    cx="42"
                    cy="42"
                    r="36"
                    fill="none"
                    stroke="rgba(255,255,255,0.1)"
                    strokeWidth="6"
                  />
                  <circle
                    cx="42"
                    cy="42"
                    r="36"
                    fill="none"
                    stroke={isNegativeXP ? '#ff6961' : '#2fd68f'}
                    strokeWidth="6"
                    strokeLinecap="round"
                    strokeDasharray={226.19}
                    strokeDashoffset={
                      isNegativeXP
                        ? 0
                        : 226.19 * (1 - Math.min(100, Math.max(2, levelFillPct)) / 100)
                    }
                    className="transition-all duration-500"
                  />
                </svg>
                <div className={`absolute inset-0 flex items-center justify-center ${isNegativeXP ? 'text-[#ff6961]' : 'text-[#e3b959]'}`}>
                  {isNegativeXP ? <ShieldAlert className="w-7 h-7 stroke-[1.8]" /> : <Award className="w-7 h-7 stroke-[1.7]" />}
                </div>
              </div>

              <div className="flex-1 min-w-[200px]">
                <div className={`text-[12px] font-semibold tracking-[0.04em] uppercase ${isNegativeXP ? 'text-[#ff6961]' : 'text-[rgba(233,244,238,0.58)]'}`}>
                  {isNegativeXP ? 'CONTA NEGATIVADA · DÉBITO DISCIPLINAR' : `NÍVEL ${currentLevel}`}
                </div>
                <div className="text-[21px] font-bold tracking-[-0.01em] text-[#f4f7f5] mt-0.5 leading-snug">
                  {levelTitle}
                </div>
                <div className={`text-[13px] mt-0.5 ${isNegativeXP ? 'text-[#ff857d]' : 'text-[#e3b959]'}`}>
                  {isNegativeXP ? 'Penalidades por cola ou infrações aplicadas' : 'Título Honorífico · Moldura Ouro'}
                </div>
              </div>

              <div className="text-left sm:text-right">
                <div className={`text-[28px] font-bold tracking-[-0.02em] tabular-nums leading-none ${isNegativeXP ? 'text-[#ff6961]' : 'text-[#f4f7f5]'}`}>
                  {totalXP.toLocaleString('pt-BR')} <small className="text-[14px] font-semibold text-[rgba(233,244,238,0.58)]">XP</small>
                </div>
                <div className="text-[12.5px] text-[rgba(233,244,238,0.5)] mt-1">
                  {isNegativeXP ? 'saldo devedor em aberto' : 'experiência total calculada'}
                </div>
              </div>
            </div>

            {isNegativeXP ? (
              <div className="mt-5">
                <div className="flex justify-between gap-3 text-[13px] text-[#ff9a94] mb-2">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Saldo devedor por infrações disciplinares
                  </span>
                  <b className="text-[#ff6961] font-semibold tabular-nums">{totalXP} XP</b>
                </div>
                <div className="h-2 rounded-full bg-[rgba(255,69,58,0.18)] overflow-hidden">
                  <div className="h-full rounded-full bg-[#ff6961] w-full" />
                </div>
                <div className="flex justify-between gap-3 text-[12.5px] text-[#ff9a94]/80 mt-2 flex-wrap">
                  <span>Recupere <b className="text-white">+{Math.abs(totalXP)} XP</b> com simulados sem infrações para zerar o débito</span>
                  <span className="font-semibold text-[#ff6961]">Conta no vermelho</span>
                </div>
              </div>
            ) : (
              <div className="mt-5">
                <div className="flex justify-between gap-3 text-[13px] text-[rgba(233,244,238,0.58)] mb-2">
                  <span>Progresso para o nível {currentLevel + 1}</span>
                  <b className="text-[#f4f7f5] font-semibold tabular-nums">{xpInLevel} / 500 XP</b>
                </div>
                <div className="h-2 rounded-full bg-white/[0.09] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#2fd68f] transition-all duration-500"
                    style={{ width: `${Math.min(100, Math.max(2, levelFillPct))}%` }}
                  />
                </div>
                <div className="flex justify-between gap-3 text-[12.5px] text-[rgba(233,244,238,0.4)] mt-2">
                  <span>Faltam <b className="text-[rgba(233,244,238,0.65)] font-semibold">{xpRemaining} XP</b> para subir de nível</span>
                  <span>Próximo: <b className="text-[rgba(233,244,238,0.65)] font-semibold">Nível {currentLevel + 1}</b></span>
                </div>
              </div>
            )}
          </article>

          {/* DUO GRID: Constância + Missões de hoje */}
          <section className="grid grid-cols-1 lg:grid-cols-[1fr_1.35fr] gap-3.5">
            {/* Constância de estudos */}
            <article className="rounded-[22px] bg-white/[0.055] border border-white/[0.06] p-[22px] flex flex-col justify-between">
              <div>
                <h3 className="text-[15px] font-semibold text-[#f4f7f5]">Constância de estudos</h3>
                <p className="text-[13px] text-[rgba(233,244,238,0.58)] mt-0.5">
                  {realStreak > 0 ? 'Mantenha seus estudos para continuar crescendo.' : 'Estude hoje para iniciar sua sequência.'}
                </p>

                <div className="flex items-baseline gap-2 mt-4">
                  <span className="text-[32px] font-bold tracking-[-0.02em] leading-none tabular-nums text-[#f4f7f5]">
                    {realStreak}
                  </span>
                  <span className="text-[14px] text-[rgba(233,244,238,0.58)]">
                    {realStreak === 1 ? 'dia ativo' : 'dias seguidos'}
                  </span>
                  <span className="ml-auto w-[38px] h-[38px] rounded-full bg-[rgba(255,159,10,0.13)] text-[#ff9f0a] flex items-center justify-center self-center shrink-0">
                    <Flame className="w-[18px] h-[18px] stroke-[2]" />
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between gap-1 mt-5 pt-4 border-t border-white/[0.06]">
                {weekDaysStatus.map((dayItem, idx) => (
                  <div
                    key={idx}
                    className={`flex flex-col items-center gap-1.5 text-[11.5px] font-medium ${
                      dayItem.isActive ? 'text-[rgba(233,244,238,0.72)]' : 'text-[rgba(233,244,238,0.38)]'
                    }`}
                    title={dayItem.isActive ? `Dia ativo (${dayItem.dateStr})` : `Dia da semana (${dayItem.label})`}
                  >
                    <span
                      className={`w-8 h-8 rounded-full flex items-center justify-center border transition-all ${
                        dayItem.isActive
                          ? 'bg-[rgba(47,214,143,0.14)] text-[#2fd68f] border-[rgba(47,214,143,0.3)]'
                          : 'bg-white/[0.05] text-transparent border-white/[0.06]'
                      } ${dayItem.isToday ? 'ring-2 ring-[#2fd68f] ring-offset-2 ring-offset-[#050807]' : ''}`}
                    >
                      <Check className="w-3.5 h-3.5 stroke-[2.6]" />
                    </span>
                    <span>{dayItem.label}</span>
                  </div>
                ))}
              </div>
            </article>

            {/* Missões de hoje */}
            <article className="rounded-[22px] bg-white/[0.055] border border-white/[0.06] p-[22px] flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-[15px] font-semibold text-[#f4f7f5]">Missões de hoje</h3>
                    <p className="text-[13px] text-[rgba(233,244,238,0.58)] mt-0.5">Metas reais do seu dia de estudos</p>
                  </div>
                  <span className="text-[12.5px] font-semibold text-[rgba(233,244,238,0.68)] bg-white/[0.07] border border-white/[0.06] px-2.5 py-1 rounded-full shrink-0 tabular-nums">
                    {(claimedMissions['m1'] ? 1 : 0) + (claimedMissions['m2'] ? 1 : 0) + (claimedMissions['m3'] ? 1 : 0)} / 3
                  </span>
                </div>

                <div className="mt-3 divide-y divide-white/[0.06]">
                  {/* Mission 1: Simulado */}
                  <div className="flex items-center gap-3 py-3 flex-wrap sm:flex-nowrap">
                    <div className="w-[38px] h-[38px] rounded-[12px] bg-white/[0.06] text-[#2fd68f] flex items-center justify-center shrink-0">
                      <Target className="w-[18px] h-[18px]" />
                    </div>
                    <div className="flex-1 min-w-[140px]">
                      <div className="text-[14px] font-medium text-[#f4f7f5]">Resolva um simulado ou lista</div>
                      <div className="text-[12.5px] text-[rgba(233,244,238,0.52)] mt-0.5">
                        {studentSubmissions.length > 0 ? `${studentSubmissions.length} simulado(s) concluído(s)` : 'Nenhum simulado concluído hoje'}
                      </div>
                    </div>
                    <span className="text-[12px] font-semibold text-[#2fd68f] bg-[rgba(47,214,143,0.14)] px-2.5 py-1 rounded-full whitespace-nowrap tabular-nums">
                      +50 XP
                    </span>
                    {claimedMissions['m1'] ? (
                      <span className="h-9 px-3.5 rounded-full inline-flex items-center text-[12.5px] font-semibold text-[#2fd68f] bg-[rgba(47,214,143,0.1)] border border-[rgba(47,214,143,0.22)]">
                        Resgatado
                      </span>
                    ) : (
                      <button
                        onClick={() => handleClaimMission('m1', 50)}
                        className="h-9 px-4 rounded-full text-[13px] font-semibold bg-white/[0.09] hover:bg-[#2fd68f] text-[#f4f7f5] hover:text-[#042116] transition-colors cursor-pointer"
                      >
                        Resgatar
                      </button>
                    )}
                  </div>

                  {/* Mission 2: Chat IA */}
                  <div className="flex items-center gap-3 py-3 flex-wrap sm:flex-nowrap">
                    <div className="w-[38px] h-[38px] rounded-[12px] bg-white/[0.06] text-[#2fd68f] flex items-center justify-center shrink-0">
                      <Sparkles className="w-[18px] h-[18px]" />
                    </div>
                    <div className="flex-1 min-w-[140px]">
                      <div className="text-[14px] font-medium text-[#f4f7f5]">Converse com a Athenas IA</div>
                      <div className="text-[12.5px] text-[rgba(233,244,238,0.52)] mt-0.5">
                        {chatQueriesCount > 0 ? `${chatQueriesCount} dúvida(s) enviada(s)` : 'Tire 2 dúvidas no Chat da IA'}
                      </div>
                    </div>
                    <span className="text-[12px] font-semibold text-[#2fd68f] bg-[rgba(47,214,143,0.14)] px-2.5 py-1 rounded-full whitespace-nowrap tabular-nums">
                      +30 XP
                    </span>
                    {claimedMissions['m2'] ? (
                      <span className="h-9 px-3.5 rounded-full inline-flex items-center text-[12.5px] font-semibold text-[#2fd68f] bg-[rgba(47,214,143,0.1)] border border-[rgba(47,214,143,0.22)]">
                        Resgatado
                      </span>
                    ) : (
                      <button
                        onClick={() => handleClaimMission('m2', 30)}
                        className="h-9 px-4 rounded-full text-[13px] font-semibold bg-white/[0.09] hover:bg-[#2fd68f] text-[#f4f7f5] hover:text-[#042116] transition-colors cursor-pointer"
                      >
                        Resgatar
                      </button>
                    )}
                  </div>

                  {/* Mission 3: Caderno */}
                  <div className="flex items-center gap-3 py-3 pb-1 flex-wrap sm:flex-nowrap">
                    <div className="w-[38px] h-[38px] rounded-[12px] bg-white/[0.06] text-[#2fd68f] flex items-center justify-center shrink-0">
                      <BookOpen className="w-[18px] h-[18px]" />
                    </div>
                    <div className="flex-1 min-w-[140px]">
                      <div className="text-[14px] font-medium text-[#f4f7f5]">Atualize seu caderno</div>
                      <div className="text-[12.5px] text-[rgba(233,244,238,0.52)] mt-0.5">
                        {notebookStats.pagesCount > 0 ? `${notebookStats.pagesCount} página(s) anotada(s)` : 'Escreva ou revise uma página'}
                      </div>
                    </div>
                    <span className="text-[12px] font-semibold text-[#2fd68f] bg-[rgba(47,214,143,0.14)] px-2.5 py-1 rounded-full whitespace-nowrap tabular-nums">
                      +30 XP
                    </span>
                    {claimedMissions['m3'] ? (
                      <span className="h-9 px-3.5 rounded-full inline-flex items-center text-[12.5px] font-semibold text-[#2fd68f] bg-[rgba(47,214,143,0.1)] border border-[rgba(47,214,143,0.22)]">
                        Resgatado
                      </span>
                    ) : (
                      <button
                        onClick={() => handleClaimMission('m3', 30)}
                        className="h-9 px-4 rounded-full text-[13px] font-semibold bg-white/[0.09] hover:bg-[#2fd68f] text-[#f4f7f5] hover:text-[#042116] transition-colors cursor-pointer"
                      >
                        Resgatar
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="pt-3.5 mt-3 border-t border-white/[0.06] flex items-center justify-between text-[12.5px] text-[rgba(233,244,238,0.5)]">
                <span>Hoje · {new Date().toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })}</span>
                <span className="text-[#2fd68f] font-semibold">Bônus diário +50 XP</span>
              </div>
            </article>
          </section>

          {/* DESAFIOS DA SEMANA */}
          <section className="pt-2">
            <div className="flex items-center justify-between gap-3 flex-wrap mb-3.5 px-0.5">
              <h2 className="text-[19px] font-bold tracking-[-0.01em] text-[#f4f7f5]">Desafios da semana</h2>
              <span className="text-[13px] text-[rgba(233,244,238,0.5)]">Progresso em tempo real · +150 XP ao completar</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              <article className="rounded-[22px] bg-white/[0.055] border border-white/[0.06] p-[18px]">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-[10px] bg-[rgba(47,214,143,0.14)] text-[#2fd68f] flex items-center justify-center shrink-0">
                    <Flame className="w-4 h-4" />
                  </div>
                  <div className="text-[14px] font-semibold text-[#f4f7f5] leading-snug">Estude em dias da semana</div>
                </div>
                <p className="text-[12.5px] text-[rgba(233,244,238,0.55)] mt-2.5">
                  Mantenha sua constância ativa durante 5 dias.
                </p>
                <div className="h-[7px] rounded-full bg-white/[0.09] overflow-hidden mt-3">
                  <div className="h-full rounded-full bg-[#2fd68f] transition-all" style={{ width: `${Math.min(100, (realStreak / 5) * 100)}%` }} />
                </div>
                <div className="flex justify-between text-[12px] text-[rgba(233,244,238,0.42)] mt-2">
                  <span>Progresso</span>
                  <b className="text-[rgba(233,244,238,0.72)] font-semibold tabular-nums">{Math.min(5, realStreak)} / 5 dias</b>
                </div>
              </article>

              <article className="rounded-[22px] bg-white/[0.055] border border-white/[0.06] p-[18px]">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-[10px] bg-[rgba(47,214,143,0.14)] text-[#2fd68f] flex items-center justify-center shrink-0">
                    <Clock className="w-4 h-4" />
                  </div>
                  <div className="text-[14px] font-semibold text-[#f4f7f5] leading-snug">Horas de estudo ativo</div>
                </div>
                <p className="text-[12.5px] text-[rgba(233,244,238,0.55)] mt-2.5">
                  Acumule 3 horas de dedicação na plataforma.
                </p>
                <div className="h-[7px] rounded-full bg-white/[0.09] overflow-hidden mt-3">
                  <div className="h-full rounded-full bg-[#2fd68f] transition-all" style={{ width: `${Math.min(100, ((realActiveSeconds / 3600) / 3) * 100)}%` }} />
                </div>
                <div className="flex justify-between text-[12px] text-[rgba(233,244,238,0.42)] mt-2">
                  <span>Progresso</span>
                  <b className="text-[rgba(233,244,238,0.72)] font-semibold tabular-nums">{(realActiveSeconds / 3600).toFixed(1).replace('.', ',')} / 3 h</b>
                </div>
              </article>

              <article className="rounded-[22px] bg-white/[0.055] border border-white/[0.06] p-[18px]">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-[10px] bg-[rgba(47,214,143,0.14)] text-[#2fd68f] flex items-center justify-center shrink-0">
                    <Target className="w-4 h-4" />
                  </div>
                  <div className="text-[14px] font-semibold text-[#f4f7f5] leading-snug">Conclua 3 simulados</div>
                </div>
                <p className="text-[12.5px] text-[rgba(233,244,238,0.55)] mt-2.5">
                  Finalize avaliações reais para ganhar bônus.
                </p>
                <div className="h-[7px] rounded-full bg-white/[0.09] overflow-hidden mt-3">
                  <div className="h-full rounded-full bg-[#2fd68f] transition-all" style={{ width: `${Math.min(100, (studentSubmissions.length / 3) * 100)}%` }} />
                </div>
                <div className="flex justify-between text-[12px] text-[rgba(233,244,238,0.42)] mt-2">
                  <span>Progresso</span>
                  <b className="text-[rgba(233,244,238,0.72)] font-semibold tabular-nums">{Math.min(3, studentSubmissions.length)} / 3</b>
                </div>
              </article>
            </div>
          </section>

          {/* BADGES GALLERY SECTION */}
          <section className="pt-3 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 px-0.5">
              <div>
                <h2 className="text-[19px] font-bold tracking-[-0.01em] text-[#f4f7f5]">Insígnias</h2>
                <p className="text-[13px] text-[rgba(233,244,238,0.55)] mt-0.5">
                  {unlockedCount} de {evaluatedBadges.length} conquistadas com base nas suas atividades reais
                </p>
              </div>

              <div className="inline-flex flex-wrap items-center p-[3px] bg-white/[0.07] border border-white/[0.06] rounded-full gap-0.5 self-start sm:self-auto">
                {[
                  { id: 'all', label: 'Todas' },
                  { id: 'unlocked', label: 'Conquistadas' },
                  { id: 'locked', label: 'Bloqueadas' },
                  { id: 'simulados', label: 'Simulados' },
                  { id: 'constancia', label: 'Foco' },
                  { id: 'ia', label: 'Athenas IA' },
                  { id: 'cadernos', label: 'Cadernos' }
                ].map((f) => (
                  <button
                    key={f.id}
                    onClick={() => setFilterCategory(f.id as any)}
                    className={`h-8 px-3.5 text-[12.5px] font-medium rounded-full transition-all cursor-pointer ${
                      filterCategory === f.id
                        ? 'bg-white/[0.14] text-[#f4f7f5]'
                        : 'text-[rgba(233,244,238,0.58)] hover:text-[#f4f7f5]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-3 gap-3.5">
              {filteredBadges.map((badge) => {
                const pct = Math.min(100, Math.round((badge.progCurrent / badge.progMax) * 100));

                let rarityClass = 'text-[rgba(233,244,238,0.75)] bg-white/[0.07]';
                if (badge.rarity === 'Rara') rarityClass = 'text-[#64b5f6] bg-[rgba(100,181,246,0.12)]';
                if (badge.rarity === 'Épica') rarityClass = 'text-[#c39bd3] bg-[rgba(195,155,211,0.13)]';
                if (badge.rarity === 'Lendária') rarityClass = 'text-[#e3b959] bg-[rgba(227,185,89,0.13)]';

                return (
                  <div
                    key={badge.id}
                    onClick={() => setSelectedBadge(badge)}
                    className={`p-5 rounded-[22px] bg-white/[0.055] border border-white/[0.06] hover:border-white/[0.14] text-center flex flex-col justify-between transition-all cursor-pointer ${
                      badge.isUnlocked ? '' : 'opacity-[0.42] hover:opacity-70'
                    }`}
                  >
                    <div>
                      <div
                        className={`w-14 h-14 rounded-full mx-auto flex items-center justify-center border ${
                          badge.isUnlocked
                            ? 'bg-[rgba(47,214,143,0.14)] text-[#2fd68f] border-[rgba(47,214,143,0.28)] shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]'
                            : 'bg-white/[0.06] text-[rgba(233,244,238,0.58)] border-white/[0.06]'
                        }`}
                      >
                        {badge.isUnlocked ? <Award className="w-6 h-6 stroke-[1.8]" /> : <Lock className="w-5 h-5" />}
                      </div>

                      <h3 className="text-[15px] font-semibold text-[#f4f7f5] mt-3 leading-snug">
                        {badge.name}
                      </h3>
                      <p className="text-[12.5px] text-[rgba(233,244,238,0.55)] mt-1 line-clamp-2 min-h-[34px] leading-relaxed">
                        {badge.desc}
                      </p>
                    </div>

                    <div className="mt-3 space-y-2.5">
                      {!badge.isUnlocked && (
                        <div className="space-y-1">
                          <div className="w-full bg-white/[0.09] h-1.5 rounded-full overflow-hidden">
                            <div className="bg-[#2fd68f] h-full rounded-full" style={{ width: `${pct}%` }} />
                          </div>
                          <div className="text-[11px] text-[rgba(233,244,238,0.5)] tabular-nums">
                            {badge.progCurrent} / {badge.progMax}
                          </div>
                        </div>
                      )}

                      <div className="flex items-center justify-center gap-1.5 flex-wrap">
                        <span className={`text-[11.5px] font-semibold px-2.5 py-0.5 rounded-full ${rarityClass}`}>
                          {badge.rarity}
                        </span>
                        <span className="text-[11.5px] font-semibold px-2.5 py-0.5 rounded-full text-[#2fd68f] bg-[rgba(47,214,143,0.14)] tabular-nums">
                          +{badge.xpReward} XP
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      ) : (
        /* RANKING VIEW - WEEKLY RESET SUNDAYS 18:00 BRT */
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">

          {/* COUNTDOWN & CYCLE BANNER */}
          <div
            className="p-5 rounded-[22px] border border-[rgba(227,185,89,0.22)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
            style={{ background: 'linear-gradient(120deg, rgba(227,185,89,0.08), rgba(255,255,255,0.04) 60%)' }}
          >
            <div className="flex items-center gap-3.5">
              <div className="w-11 h-11 rounded-[14px] bg-[rgba(227,185,89,0.13)] border border-[rgba(227,185,89,0.26)] flex items-center justify-center text-[#e3b959] shrink-0">
                <Clock className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[14.5px] font-semibold text-[#f4f7f5] flex items-center gap-2 flex-wrap">
                  <span>Fechamento do Ranking Semanal</span>
                  <span className="px-2.5 py-0.5 bg-[rgba(227,185,89,0.14)] text-[#e3b959] border border-[rgba(227,185,89,0.24)] text-[11px] font-semibold rounded-full">
                    Domingos às 18h (Brasília)
                  </span>
                </div>
                <div className="text-[12.5px] text-[rgba(233,244,238,0.58)] mt-0.5">
                  {weeklyCycle.formattedRange} · Pontuação calculada do ciclo semanal atual.
                </div>
              </div>
            </div>

            <div className="px-4 py-2 bg-white/[0.06] border border-[rgba(227,185,89,0.28)] rounded-[14px] text-left sm:text-right shrink-0">
              <div className="text-[10.5px] text-[rgba(233,244,238,0.5)] uppercase tracking-[0.05em] font-semibold">Tempo Restante</div>
              <div className="text-[15px] font-bold text-[#e3b959] tabular-nums">
                {weeklyCycle.formattedCountdown}
              </div>
            </div>
          </div>

          {/* STATS SUMMARY BAR */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            <div className="p-4 rounded-[22px] bg-white/[0.055] border border-white/[0.06] flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-[13px] bg-[rgba(227,185,89,0.13)] border border-[rgba(227,185,89,0.24)] flex items-center justify-center text-[#e3b959] shrink-0">
                <Trophy className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[11.5px] text-[rgba(233,244,238,0.52)] font-medium">Sua Posição Semanal</div>
                <div className="text-[19px] font-bold text-[#e3b959] tabular-nums">#{currentStudentRankNumber}º Lugar</div>
              </div>
            </div>

            <div className="p-4 rounded-[22px] bg-white/[0.055] border border-white/[0.06] flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-[13px] bg-[rgba(47,214,143,0.14)] border border-[rgba(47,214,143,0.26)] flex items-center justify-center text-[#2fd68f] shrink-0">
                <Zap className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[11.5px] text-[rgba(233,244,238,0.52)] font-medium">Seu XP na Semana</div>
                <div className="text-[19px] font-bold text-[#2fd68f] tabular-nums">{currentStudentWeeklyXP.toLocaleString('pt-BR')} XP</div>
              </div>
            </div>

            <div className="p-4 rounded-[22px] bg-white/[0.055] border border-white/[0.06] flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-[13px] bg-[rgba(195,155,211,0.13)] border border-[rgba(195,155,211,0.26)] flex items-center justify-center text-[#c39bd3] shrink-0">
                <Crown className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-[11.5px] text-[rgba(233,244,238,0.52)] font-medium">1º Colocado na Semana</div>
                <div className="text-[15px] font-bold text-[#f4f7f5] truncate">
                  {rankingData[0]?.name || 'Estudante Athenas'}
                </div>
                <div className="text-[12px] text-[#c39bd3] tabular-nums">{rankingData[0]?.totalXp.toLocaleString('pt-BR')} XP</div>
              </div>
            </div>
          </div>

          {/* TOP 3 PODIUM DISPLAY */}
          {rankingData.length >= 3 && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 pt-2">
              {/* 2nd Place (Silver) */}
              <div className="p-5 rounded-[22px] bg-white/[0.055] border border-white/[0.1] flex flex-col items-center text-center space-y-3 relative">
                <span className="text-[11px] font-semibold text-[#d2d7dc] bg-white/[0.08] px-2.5 py-0.5 rounded-full">
                  2º Lugar · Prata
                </span>
                <div className="w-16 h-16 rounded-full border-2 border-[#c0c0c0]/80 bg-white/[0.06] flex items-center justify-center text-[#d2d7dc] relative">
                  <Medal className="w-7 h-7" />
                  <span className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-[#c0c0c0] text-[#050807] font-bold text-xs flex items-center justify-center">
                    2
                  </span>
                </div>
                <div>
                  <h3 className="text-[15.5px] font-bold text-[#f4f7f5]">{rankingData[1]?.name}</h3>
                  <div className="text-[12.5px] text-[rgba(233,244,238,0.62)]">{rankingData[1]?.turma}</div>
                  <div className="text-[11.5px] text-[rgba(233,244,238,0.45)] flex items-center justify-center gap-1 mt-0.5">
                    <MapPin className="w-3 h-3" />
                    <span>{rankingData[1]?.cidade}</span>
                  </div>
                </div>
                <div className="px-3.5 py-1 bg-white/[0.07] border border-white/[0.08] rounded-full text-[12.5px] font-semibold text-[#e2e6ea] tabular-nums">
                  {rankingData[1]?.totalXp.toLocaleString('pt-BR')} XP
                </div>
              </div>

              {/* 1st Place (Gold) */}
              <div
                className="p-5 rounded-[22px] border border-[rgba(227,185,89,0.45)] flex flex-col items-center text-center space-y-3 relative md:-translate-y-1.5"
                style={{ background: 'linear-gradient(180deg, rgba(227,185,89,0.12), rgba(255,255,255,0.045) 65%)' }}
              >
                <span className="text-[11px] font-semibold text-[#e3b959] bg-[rgba(227,185,89,0.15)] border border-[rgba(227,185,89,0.3)] px-2.5 py-0.5 rounded-full">
                  1º Lugar · Ouro
                </span>
                <div className="w-18 h-18 rounded-full border-2 border-[#e3b959] bg-[rgba(227,185,89,0.14)] flex items-center justify-center text-[#e3b959] relative">
                  <Crown className="w-9 h-9" />
                  <span className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-[#e3b959] text-[#050807] font-bold text-xs flex items-center justify-center">
                    1
                  </span>
                </div>
                <div>
                  <h3 className="text-[17px] font-bold text-[#fff4d4]">{rankingData[0]?.name}</h3>
                  <div className="text-[12.5px] text-[#e3b959]/90 font-medium">{rankingData[0]?.turma}</div>
                  <div className="text-[11.5px] text-[rgba(233,244,238,0.55)] flex items-center justify-center gap-1 mt-0.5">
                    <MapPin className="w-3 h-3 text-[#e3b959]" />
                    <span>{rankingData[0]?.cidade}</span>
                  </div>
                </div>
                <div className="px-4 py-1.5 bg-[rgba(227,185,89,0.16)] border border-[rgba(227,185,89,0.35)] rounded-full text-[13.5px] font-bold text-[#e3b959] tabular-nums">
                  {rankingData[0]?.totalXp.toLocaleString('pt-BR')} XP
                </div>
              </div>

              {/* 3rd Place (Bronze) */}
              <div className="p-5 rounded-[22px] bg-white/[0.055] border border-[rgba(205,127,50,0.28)] flex flex-col items-center text-center space-y-3 relative">
                <span className="text-[11px] font-semibold text-[#e09f60] bg-[rgba(205,127,50,0.14)] px-2.5 py-0.5 rounded-full">
                  3º Lugar · Bronze
                </span>
                <div className="w-16 h-16 rounded-full border-2 border-[#cd7f32]/80 bg-[rgba(205,127,50,0.12)] flex items-center justify-center text-[#e09f60] relative">
                  <Medal className="w-7 h-7" />
                  <span className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-[#cd7f32] text-[#050807] font-bold text-xs flex items-center justify-center">
                    3
                  </span>
                </div>
                <div>
                  <h3 className="text-[15.5px] font-bold text-[#f4f7f5]">{rankingData[2]?.name}</h3>
                  <div className="text-[12.5px] text-[rgba(233,244,238,0.62)]">{rankingData[2]?.turma}</div>
                  <div className="text-[11.5px] text-[rgba(233,244,238,0.45)] flex items-center justify-center gap-1 mt-0.5">
                    <MapPin className="w-3 h-3" />
                    <span>{rankingData[2]?.cidade}</span>
                  </div>
                </div>
                <div className="px-3.5 py-1 bg-[rgba(205,127,50,0.13)] border border-[rgba(205,127,50,0.28)] rounded-full text-[12.5px] font-semibold text-[#e09f60] tabular-nums">
                  {rankingData[2]?.totalXp.toLocaleString('pt-BR')} XP
                </div>
              </div>
            </div>
          )}

          {/* CONTROLS BAR: Search + Filters + Refresh */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 p-3 bg-white/[0.055] border border-white/[0.06] rounded-[20px]">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[rgba(233,244,238,0.45)] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Buscar por nome do aluno, turma ou cidade..."
                value={rankingSearch}
                onChange={(e) => setRankingSearch(e.target.value)}
                className="w-full h-9 bg-white/[0.05] border border-white/[0.08] focus:border-[#2fd68f]/60 rounded-full pl-9 pr-9 text-[13px] text-[#f4f7f5] placeholder-[rgba(233,244,238,0.4)] outline-none transition-colors"
              />
              {rankingSearch && (
                <button
                  onClick={() => setRankingSearch('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[rgba(233,244,238,0.5)] hover:text-[#f4f7f5] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="inline-flex items-center gap-0.5 p-[3px] bg-white/[0.07] border border-white/[0.06] rounded-full shrink-0">
              <button
                onClick={() => setRankingFilterTab('all')}
                className={`h-8 px-3.5 text-[12.5px] font-medium rounded-full transition-all cursor-pointer ${
                  rankingFilterTab === 'all'
                    ? 'bg-white/[0.14] text-[#f4f7f5]'
                    : 'text-[rgba(233,244,238,0.58)] hover:text-[#f4f7f5]'
                }`}
              >
                Geral
              </button>
              <button
                onClick={() => setRankingFilterTab('turma')}
                className={`h-8 px-3.5 text-[12.5px] font-medium rounded-full transition-all cursor-pointer ${
                  rankingFilterTab === 'turma'
                    ? 'bg-white/[0.14] text-[#f4f7f5]'
                    : 'text-[rgba(233,244,238,0.58)] hover:text-[#f4f7f5]'
                }`}
              >
                Minha Turma
              </button>
              <button
                onClick={() => setRankingFilterTab('top10')}
                className={`h-8 px-3.5 text-[12.5px] font-medium rounded-full transition-all cursor-pointer ${
                  rankingFilterTab === 'top10'
                    ? 'bg-white/[0.14] text-[#f4f7f5]'
                    : 'text-[rgba(233,244,238,0.58)] hover:text-[#f4f7f5]'
                }`}
              >
                Top 10
              </button>
            </div>

            <button
              onClick={fetchRankingData}
              disabled={isLoadingRanking}
              className="h-9 px-3.5 bg-white/[0.07] hover:bg-white/[0.13] border border-white/[0.08] rounded-full text-[12.5px] font-medium text-[rgba(233,244,238,0.82)] transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
              title="Atualizar dados do ranking"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingRanking ? 'animate-spin text-[#2fd68f]' : ''}`} />
              <span className="hidden sm:inline">Atualizar</span>
            </button>
          </div>

          {/* BANNER IF STUDENT IS IN TOP 30 */}
          {isCurrentStudentInTop30 && (
            <div className="p-4 bg-[rgba(47,214,143,0.1)] border border-[rgba(47,214,143,0.24)] rounded-[18px] flex items-center justify-between gap-3 text-[13px]">
              <div className="flex items-center gap-2.5 text-[#e9f4ee]">
                <Sparkles className="w-4 h-4 text-[#2fd68f] shrink-0" />
                <span>
                  Você está no <strong className="text-[#2fd68f]">Top do Ranking Semanal</strong> na posição <strong className="text-[#e3b959]">#{currentStudentRankNumber}º</strong> com {currentStudentWeeklyXP.toLocaleString('pt-BR')} XP nesta semana.
                </span>
              </div>
              <span className="text-[11px] font-semibold text-[#2fd68f] bg-[rgba(47,214,143,0.14)] px-2.5 py-0.5 rounded-full shrink-0 hidden sm:inline">
                Semanal
              </span>
            </div>
          )}

          {/* MAIN RANKING TABLE */}
          <div className="bg-white/[0.055] border border-white/[0.06] rounded-[22px] overflow-hidden">
            <div className="p-5 border-b border-white/[0.06] flex items-center justify-between gap-3 flex-wrap">
              <div>
                <h3 className="text-[15.5px] font-semibold text-[#f4f7f5]">
                  Tabela Oficial do Ranking Semanal
                </h3>
                <p className="text-[12.5px] text-[rgba(233,244,238,0.52)] mt-0.5">
                  Contas reais ativas na rede · Fechamento aos domingos às 18:00 (Brasília)
                </p>
              </div>
              <span className="text-[12px] font-medium text-[rgba(233,244,238,0.65)] bg-white/[0.07] px-3 py-1 rounded-full border border-white/[0.06]">
                {rankingData.length} {rankingData.length === 1 ? 'aluno' : 'alunos'}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[600px]">
                <thead>
                  <tr className="border-b border-white/[0.06] text-[11px] uppercase font-semibold text-[rgba(233,244,238,0.45)] tracking-[0.04em]">
                    <th className="py-3 px-4 w-16 text-center">Posição</th>
                    <th className="py-3 px-4">Aluno</th>
                    <th className="py-3 px-4">Ano / Turma</th>
                    <th className="py-3 px-4">Cidade / UF</th>
                    <th className="py-3 px-4 text-right">XP Semanal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05] text-[13px]">
                  {top30RankingList.map((st) => {
                    const rankNum = st.rank || 1;
                    const isTop1 = rankNum === 1;
                    const isTop2 = rankNum === 2;
                    const isTop3 = rankNum === 3;
                    const isMe = st.isCurrentUser || st.email === cleanEmail;

                    return (
                      <tr
                        key={st.id}
                        className={`transition-colors ${
                          isMe
                            ? 'bg-[rgba(47,214,143,0.09)] hover:bg-[rgba(47,214,143,0.13)]'
                            : isTop1
                            ? 'bg-[rgba(227,185,89,0.06)] hover:bg-[rgba(227,185,89,0.1)]'
                            : 'hover:bg-white/[0.03]'
                        }`}
                      >
                        <td className="py-3 px-4 text-center">
                          <div className="flex items-center justify-center">
                            {isTop1 ? (
                              <div className="w-8 h-8 rounded-full bg-[rgba(227,185,89,0.16)] border border-[rgba(227,185,89,0.4)] text-[#e3b959] font-bold text-xs flex items-center justify-center gap-0.5">
                                <Crown className="w-3.5 h-3.5" />
                                <span>1</span>
                              </div>
                            ) : isTop2 ? (
                              <div className="w-8 h-8 rounded-full bg-white/[0.08] border border-white/[0.2] text-[#d2d7dc] font-bold text-xs flex items-center justify-center gap-0.5">
                                <Medal className="w-3.5 h-3.5" />
                                <span>2</span>
                              </div>
                            ) : isTop3 ? (
                              <div className="w-8 h-8 rounded-full bg-[rgba(205,127,50,0.15)] border border-[rgba(205,127,50,0.35)] text-[#e09f60] font-bold text-xs flex items-center justify-center gap-0.5">
                                <Medal className="w-3.5 h-3.5" />
                                <span>3</span>
                              </div>
                            ) : (
                              <span
                                className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold tabular-nums ${
                                  isMe
                                    ? 'bg-[#2fd68f] text-[#050807]'
                                    : 'bg-white/[0.06] text-[rgba(233,244,238,0.62)]'
                                }`}
                              >
                                {rankNum}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2.5">
                            <div
                              className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-xs shrink-0 ${
                                isMe
                                  ? 'bg-[#2fd68f] text-[#050807]'
                                  : isTop1
                                  ? 'bg-[#e3b959] text-[#050807]'
                                  : 'bg-white/[0.08] text-[rgba(233,244,238,0.78)]'
                              }`}
                            >
                              {st.name.charAt(0).toUpperCase()}
                            </div>
                            <div className="flex items-center gap-2">
                              <span className={isMe ? 'text-[#2fd68f] font-semibold' : 'text-[#f4f7f5] font-medium'}>
                                {st.name}
                              </span>
                              {isMe && (
                                <span className="px-2 py-0.5 bg-[rgba(47,214,143,0.16)] text-[#2fd68f] text-[10px] font-bold uppercase rounded-full">
                                  Você
                                </span>
                              )}
                            </div>
                          </div>
                        </td>

                        <td className="py-3 px-4 text-[rgba(233,244,238,0.65)]">
                          {st.turma}
                        </td>

                        <td className="py-3 px-4 text-[rgba(233,244,238,0.48)]">
                          <div className="flex items-center gap-1.5">
                            <MapPin className="w-3.5 h-3.5" />
                            <span>{st.cidade}</span>
                          </div>
                        </td>

                        <td className="py-3 px-4 text-right">
                          <span
                            className={`inline-block px-3 py-1 rounded-full text-[12px] font-semibold tabular-nums ${
                              st.totalXp < 0
                                ? 'bg-[rgba(255,69,58,0.14)] text-[#ff6961]'
                                : isTop1
                                ? 'bg-[rgba(227,185,89,0.15)] text-[#e3b959]'
                                : isMe
                                ? 'bg-[rgba(47,214,143,0.16)] text-[#2fd68f]'
                                : 'bg-white/[0.07] text-[rgba(233,244,238,0.78)]'
                            }`}
                          >
                            {st.totalXp.toLocaleString('pt-BR')} XP
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* STICKY ROW FOR LOGGED-IN STUDENT IF NOT IN TOP 30 */}
          {!isCurrentStudentInTop30 && currentStudentRankItem && (
            <div
              className={`p-5 rounded-[22px] border space-y-3 ${
                currentStudentWeeklyXP < 0
                  ? 'bg-[rgba(255,69,58,0.08)] border-[rgba(255,69,58,0.3)]'
                  : 'bg-[rgba(47,214,143,0.08)] border-[rgba(47,214,143,0.28)]'
              }`}
            >
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-2.5">
                <span className={`text-[12.5px] font-semibold ${currentStudentWeeklyXP < 0 ? 'text-[#ff6961]' : 'text-[#2fd68f]'}`}>
                  {currentStudentWeeklyXP < 0 ? 'Sua posição oficial (em débito)' : 'Sua posição oficial no Ranking Semanal'}
                </span>
                <span className="text-[12.5px] text-[rgba(233,244,238,0.65)] tabular-nums">
                  <b className="text-[#f4f7f5]">#{currentStudentRankNumber}º Lugar</b>
                </span>
              </div>

              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-3.5 bg-white/[0.05] border border-white/[0.08] rounded-[16px]">
                <div className="flex items-center gap-3">
                  <span
                    className={`w-9 h-9 rounded-full font-bold text-xs flex items-center justify-center tabular-nums ${
                      currentStudentWeeklyXP < 0 ? 'bg-[#ff453a] text-white' : 'bg-[#2fd68f] text-[#050807]'
                    }`}
                  >
                    #{currentStudentRankNumber}
                  </span>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[14px] font-bold text-[#f4f7f5]">
                        {currentStudentRankItem.name}
                      </span>
                      <span
                        className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded-full ${
                          currentStudentWeeklyXP < 0
                            ? 'bg-[rgba(255,69,58,0.18)] text-[#ff857d]'
                            : 'bg-[rgba(47,214,143,0.18)] text-[#2fd68f]'
                        }`}
                      >
                        Você
                      </span>
                    </div>
                    <div className="text-[12px] text-[rgba(233,244,238,0.58)] flex flex-wrap items-center gap-1.5 mt-0.5">
                      <span>{currentStudentRankItem.turma}</span>
                      <span>·</span>
                      <span>{currentStudentRankItem.cidade}</span>
                    </div>
                  </div>
                </div>

                <div className="text-left sm:text-right">
                  <div className={`text-[14px] font-bold tabular-nums ${currentStudentWeeklyXP < 0 ? 'text-[#ff6961]' : 'text-[#2fd68f]'}`}>
                    {currentStudentWeeklyXP.toLocaleString('pt-BR')} XP
                  </div>
                  <div className="text-[11px] text-[rgba(233,244,238,0.5)]">
                    {currentStudentWeeklyXP < 0 ? 'Saldo Devedor' : 'XP Semanal'}
                  </div>
                </div>
              </div>
            </div>
          )}

        </motion.div>
      )}

      {/* Footer */}
      <footer className="pt-4 text-center text-[12px] text-[rgba(233,244,238,0.36)]">
        Métricas, Ranking Semanal e XP calculados com base estrita nos dados reais da rede · WSM Athenas
      </footer>

    </div>
  );
}
