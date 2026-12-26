import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { supabase } from '../supabase';
import { 
  Calendar as CalendarIcon, 
  ChevronLeft, 
  ChevronRight, 
  Plus, 
  X, 
  Sparkles, 
  Clock, 
  BookOpen, 
  ArrowRight, 
  CheckSquare, 
  Square, 
  Trash2, 
  Search, 
  CalendarDays, 
  Undo2, 
  CalendarClock, 
  CheckCircle2,
  CalendarCheck2,
  Tag,
  AlertCircle
} from 'lucide-react';
import { parseExamSettings, cleanExamContent, formatExamDateDisplay, cleanExamObservations, extractExamTime } from '../utils/examSettings';
import { matchesStudentTarget, matchesStudentExam } from '../utils/targetMatcher';

export interface UserCalendarItem {
  id: string;
  title: string;
  type: 'evento' | 'tarefa' | 'estudo' | 'lembrete';
  date: string; // YYYY-MM-DD
  event_date?: string;
  time?: string; // HH:MM
  priority?: 'baixa' | 'media' | 'alta';
  description?: string;
  subject?: string;
  completed?: boolean;
  createdAt: number;
}

interface AcademicCalendarProps {
  userRole: 'student' | 'teacher';
  userEmail: string;
  userName?: string;
  userTurma?: string;
  virtualClasses?: any[];
  exams?: any[]; // Physical/scheduled exams
  mockExams?: any[]; // Virtual simulations
  onStudyForExam?: (title: string, content: string) => void;
  onTakeMockExam?: () => void;
  onViewResults?: () => void;
}

export default function AcademicCalendar({
  userRole,
  userEmail,
  userName = 'Usuário',
  userTurma = '',
  virtualClasses = [],
  exams = [],
  mockExams = [],
  onStudyForExam,
  onTakeMockExam,
  onViewResults
}: AcademicCalendarProps) {
  const [currentDate, setCurrentDate] = useState(() => new Date());
  const [selectedDayStr, setSelectedDayStr] = useState<string>(() => {
    const today = new Date();
    const y = today.getFullYear();
    const m = String(today.getMonth() + 1).padStart(2, '0');
    const d = String(today.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  });

  // Filter and Search states
  const [activeFilter, setActiveFilter] = useState<'all' | 'prova' | 'simulado' | 'tarefa'>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [viewMode, setViewMode] = useState<'month' | 'agenda'>('month');

  // Custom User Items state (stored in localStorage & Supabase)
  const [userItems, setUserItems] = useState<UserCalendarItem[]>(() => {
    try {
      const storageKey = `athenas_calendar_items_${userEmail.toLowerCase().trim()}`;
      const saved = localStorage.getItem(storageKey);
      if (saved) return JSON.parse(saved);
    } catch {
      // Fallback
    }
    return [];
  });

  // Modal State for Creating Event/Task
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [newItemTitle, setNewItemTitle] = useState('');
  const [newItemType, setNewItemType] = useState<'evento' | 'tarefa' | 'estudo' | 'lembrete'>('tarefa');
  const [newItemDate, setNewItemDate] = useState(selectedDayStr);
  const [newItemTime, setNewItemTime] = useState('09:00');
  const [newItemPriority, setNewItemPriority] = useState<'baixa' | 'media' | 'alta'>('media');
  const [newItemSubject, setNewItemSubject] = useState('');
  const [newItemDescription, setNewItemDescription] = useState('');

  // Confirmation & Undo states for deletion
  const [itemToDelete, setItemToDelete] = useState<UserCalendarItem | null>(null);
  const [undoItem, setUndoItem] = useState<UserCalendarItem | null>(null);
  const [undoTimer, setUndoTimer] = useState<NodeJS.Timeout | null>(null);
  const [toastFeedback, setToastFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Helper to safely extract YYYY-MM-DD from any date string or timestamp
  const extractDateStr = useCallback((raw: any): string | null => {
    if (!raw) return null;
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      const matchIso = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (matchIso) {
        return `${matchIso[1]}-${matchIso[2]}-${matchIso[3]}`;
      }
      const matchBr = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
      if (matchBr) {
        return `${matchBr[3]}-${matchBr[2]}-${matchBr[1]}`;
      }
    }
    try {
      const d = new Date(raw);
      if (!isNaN(d.getTime())) {
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
      }
    } catch {
      // ignore
    }
    return null;
  }, []);

  // Local state for DB fetched exams/simulados to guarantee synchronization
  const [dbExams, setDbExams] = useState<any[]>([]);
  const [dbMockExams, setDbMockExams] = useState<any[]>([]);
  const [dbNotifs, setDbNotifs] = useState<any[]>([]);

  useEffect(() => {
    let isMounted = true;
    const cleanEmail = userEmail.toLowerCase().trim();

    const fetchExams = async () => {
      try {
        let query = supabase.from('wsm_exams').select('*');
        if (userRole === 'teacher' && cleanEmail) {
          query = query.eq('teacher_email', cleanEmail);
        }
        const { data, error } = await query;

        let notifsList: any[] = [];
        try {
          const { data: nData } = await supabase
            .from('wsm_notifications')
            .select('title, message')
            .order('created_at', { ascending: false })
            .limit(100);
          if (nData) notifsList = nData;
        } catch {
          // ignore
        }

        if (isMounted) {
          setDbNotifs(notifsList);
        }

        if (!error && data && isMounted) {
          let list = data;
          if (userRole === 'student') {
            const studentVCIds: string[] = (virtualClasses || []).flatMap((vc: any) =>
              [vc.id, vc.name, vc.access_code].filter(Boolean)
            );
            list = data.filter((ex: any) => {
              return matchesStudentExam(ex, cleanEmail, userTurma, studentVCIds);
            });
          }

          const enriched = list.map((ex: any) => {
            const time = extractExamTime(ex, notifsList);
            return {
              ...ex,
              exam_time: time || ex.exam_time || null,
            };
          });
          setDbExams(enriched);
        }
      } catch {
        // ignore
      }
    };

    const fetchMockExams = async () => {
      try {
        let query = supabase
          .from('wsm_mock_exams')
          .select('id, title, subject, class_name, deadline, teacher_name, teacher_email, description, created_at');
        if (userRole === 'teacher' && cleanEmail) {
          query = query.eq('teacher_email', cleanEmail);
        }
        const { data, error } = await query;
        if (!error && data && isMounted) {
          let list = data;
          if (userRole === 'student') {
            const studentVCIds: string[] = (virtualClasses || []).flatMap((vc: any) =>
              [vc.id, vc.name, vc.access_code].filter(Boolean)
            );
            list = data.filter((mock: any) => {
              const { settings } = parseExamSettings(mock.description || '');
              if (settings.is_draft || mock.is_draft === true || mock.status === 'draft') return false;
              return matchesStudentTarget(mock.class_name, cleanEmail, userTurma, studentVCIds);
            });
          }
          setDbMockExams(list);
        }
      } catch {
        // ignore
      }
    };

    fetchExams();
    fetchMockExams();

    return () => { isMounted = false; };
  }, [userRole, userEmail, userTurma, virtualClasses]);

  // Combine passed props and DB fetched items, deduplicating by ID
  const effectiveExams = useMemo(() => {
    const map = new Map<string, any>();
    [...exams, ...dbExams].forEach(item => {
      if (item && (item.id || item.title)) {
        const time = extractExamTime(item, dbNotifs);
        const enrichedItem = {
          ...item,
          exam_time: time || item.exam_time || null,
        };
        const key = item.id || `${item.title}-${item.exam_date || item.date}`;
        map.set(key, enrichedItem);
      }
    });
    return Array.from(map.values());
  }, [exams, dbExams, dbNotifs]);

  const effectiveMockExams = useMemo(() => {
    const map = new Map<string, any>();
    [...mockExams, ...dbMockExams].forEach(item => {
      if (item && (item.id || item.title)) {
        const key = item.id || `${item.title}-${item.deadline || 'sem-prazo'}`;
        map.set(key, item);
      }
    });
    return Array.from(map.values());
  }, [mockExams, dbMockExams]);

  // Fetch calendar items from Supabase with fallback to LocalStorage
  useEffect(() => {
    if (!userEmail) return;

    let isMounted = true;
    const fetchSupabaseItems = async () => {
      try {
        const { data, error } = await supabase
          .from('user_calendar_events')
          .select('*')
          .eq('user_email', userEmail.toLowerCase().trim());

        if (!error && data && isMounted) {
          const mapped: UserCalendarItem[] = data.map((row: any) => ({
            id: row.id,
            title: row.title,
            type: row.type || 'tarefa',
            date: row.event_date || row.date,
            time: row.event_time || row.time || '09:00',
            priority: row.priority || 'media',
            description: row.description || '',
            subject: row.subject || '',
            completed: Boolean(row.completed),
            createdAt: row.created_at ? new Date(row.created_at).getTime() : Date.now()
          }));

          setUserItems(mapped);
        }
      } catch {
        // Table might not exist yet, fallback silently to localStorage
      }
    };

    fetchSupabaseItems();
    return () => { isMounted = false; };
  }, [userEmail]);

  // Save custom user items to localStorage whenever updated
  useEffect(() => {
    if (!userEmail) return;
    try {
      const storageKey = `athenas_calendar_items_${userEmail.toLowerCase().trim()}`;
      localStorage.setItem(storageKey, JSON.stringify(userItems));
    } catch (err) {
      console.error('Failed to save calendar items:', err);
    }
  }, [userItems, userEmail]);

  // Keep modal date synced when selected day changes
  useEffect(() => {
    if (selectedDayStr) {
      setNewItemDate(selectedDayStr);
    }
  }, [selectedDayStr]);

  // Month navigation calculations
  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();

  const monthNames = [
    'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
  ];

  const weekDays = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

  const getDaysInMonth = (y: number, m: number) => new Date(y, m + 1, 0).getDate();
  const getFirstDayOfMonth = (y: number, m: number) => new Date(y, m, 1).getDay();

  const totalDays = getDaysInMonth(year, month);
  const firstDayIndex = getFirstDayOfMonth(year, month);

  const prevMonth = month === 0 ? 11 : month - 1;
  const prevYear = month === 0 ? year - 1 : year;
  const prevMonthDaysCount = getDaysInMonth(prevYear, prevMonth);

  const prevMonthDays = [];
  for (let i = firstDayIndex - 1; i >= 0; i--) {
    prevMonthDays.push({
      day: prevMonthDaysCount - i,
      month: prevMonth,
      year: prevYear,
      isCurrentMonth: false,
    });
  }

  const currentMonthDays = [];
  for (let i = 1; i <= totalDays; i++) {
    currentMonthDays.push({
      day: i,
      month,
      year,
      isCurrentMonth: true,
    });
  }

  const remainingCells = 42 - (prevMonthDays.length + currentMonthDays.length);
  const nextMonth = month === 11 ? 0 : month + 1;
  const nextYear = month === 11 ? year + 1 : year;

  const nextMonthDays = [];
  for (let i = 1; i <= remainingCells; i++) {
    nextMonthDays.push({
      day: i,
      month: nextMonth,
      year: nextYear,
      isCurrentMonth: false,
    });
  }

  const allCalendarDays = [...prevMonthDays, ...currentMonthDays, ...nextMonthDays];

  // Helper to fetch all events for a given YYYY-MM-DD date
  const getEventsForDate = useCallback((y: number, m: number, d: number) => {
    const formattedMonth = String(m + 1).padStart(2, '0');
    const formattedDay = String(d).padStart(2, '0');
    const dateStr = `${y}-${formattedMonth}-${formattedDay}`;

    // 1. Provas (physical exams)
    const dayExams = effectiveExams.filter(ex => {
      const exDate = extractDateStr(ex.exam_date || ex.date || ex.data_prova || ex.data);
      return exDate === dateStr;
    });

    // 2. Simulados (virtual exams)
    const dayMockExams = effectiveMockExams.filter(me => {
      const rawDeadline = me.deadline || me.due_date || me.exam_date;
      if (!rawDeadline) return false;
      const meDate = extractDateStr(rawDeadline);
      return meDate === dateStr;
    });

    // 3. User Custom Items
    const dayUserItems = userItems.filter(item => {
      const itemDate = extractDateStr(item.date || item.event_date);
      return itemDate === dateStr;
    });

    return {
      exams: dayExams,
      mockExams: dayMockExams,
      userItems: dayUserItems,
      totalCount: dayExams.length + dayMockExams.length + dayUserItems.length
    };
  }, [effectiveExams, effectiveMockExams, userItems, extractDateStr]);

  const handlePrevMonth = () => {
    setCurrentDate(prev => new Date(prev.getFullYear(), prev.getMonth() - 1, 1));
  };

  const handleNextMonth = () => {
    setCurrentDate(prev => new Date(prev.getFullYear(), prev.getMonth() + 1, 1));
  };

  const handleGoToToday = () => {
    const today = new Date();
    setCurrentDate(today);
    const y = today.getFullYear();
    const m = String(today.getMonth() + 1).padStart(2, '0');
    const d = String(today.getDate()).padStart(2, '0');
    setSelectedDayStr(`${y}-${m}-${d}`);
  };

  // Add new item
  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newItemTitle.trim() || !newItemDate) return;

    const newItem: UserCalendarItem = {
      id: `usr-item-${Date.now()}`,
      title: newItemTitle.trim(),
      type: newItemType,
      date: newItemDate,
      time: newItemTime || '09:00',
      priority: newItemPriority,
      subject: newItemSubject.trim() || undefined,
      description: newItemDescription.trim() || undefined,
      completed: false,
      createdAt: Date.now()
    };

    setUserItems(prev => [newItem, ...prev]);
    setIsModalOpen(false);

    try {
      await supabase.from('user_calendar_events').insert({
        id: newItem.id,
        user_email: userEmail.toLowerCase().trim(),
        title: newItem.title,
        type: newItem.type,
        event_date: newItem.date,
        event_time: newItem.time,
        priority: newItem.priority,
        subject: newItem.subject,
        description: newItem.description,
        completed: false
      });
    } catch {
      // Fallback already saved in localStorage
    }

    setToastFeedback({ type: 'success', message: 'Item adicionado com sucesso!' });
    setTimeout(() => setToastFeedback(null), 3500);

    // Reset fields
    setNewItemTitle('');
    setNewItemSubject('');
    setNewItemDescription('');
  };

  // Toggle task completed
  const handleToggleTaskCompleted = async (itemId: string) => {
    setUserItems(prev => prev.map(item => {
      if (item.id === itemId) {
        const nextCompleted = !item.completed;
        // update supabase
        supabase.from('user_calendar_events')
          .update({ completed: nextCompleted })
          .eq('id', itemId)
          .then();
        return { ...item, completed: nextCompleted };
      }
      return item;
    }));
  };

  // Delete item with Undo capability
  const requestDeleteUserItem = (item: UserCalendarItem) => {
    setItemToDelete(item);
  };

  const confirmDeleteUserItem = () => {
    if (!itemToDelete) return;
    const toDelete = itemToDelete;
    setItemToDelete(null);

    // Remove from state
    setUserItems(prev => prev.filter(i => i.id !== toDelete.id));

    // Supabase delete
    supabase.from('user_calendar_events').delete().eq('id', toDelete.id).then();

    // Prepare Undo
    setUndoItem(toDelete);
    if (undoTimer) clearTimeout(undoTimer);
    const timer = setTimeout(() => {
      setUndoItem(null);
      setToastFeedback(null);
    }, 6000);
    setUndoTimer(timer);

    setToastFeedback({ type: 'success', message: `"${toDelete.title}" removido.` });
  };

  const handleUndoDelete = async () => {
    if (!undoItem) return;
    const restored = undoItem;
    setUserItems(prev => [restored, ...prev]);
    setUndoItem(null);
    if (undoTimer) clearTimeout(undoTimer);

    try {
      await supabase.from('user_calendar_events').insert({
        id: restored.id,
        user_email: userEmail.toLowerCase().trim(),
        title: restored.title,
        type: restored.type,
        event_date: restored.date,
        event_time: restored.time,
        priority: restored.priority,
        subject: restored.subject,
        description: restored.description,
        completed: restored.completed
      });
    } catch {
      // ignore
    }

    setToastFeedback({ type: 'success', message: 'Exclusão desfeita com sucesso!' });
    setTimeout(() => setToastFeedback(null), 3000);
  };

  // Events for selected day
  const selectedDayEvents = useMemo(() => {
    if (!selectedDayStr) {
      return { exams: [], mockExams: [], userItems: [] };
    }
    const [y, m, d] = selectedDayStr.split('-').map(Number);
    const dayData = getEventsForDate(y, m - 1, d);

    // Apply search filter if active
    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase().trim();
      return {
        exams: dayData.exams.filter(ex => 
          (ex.title && ex.title.toLowerCase().includes(q)) || 
          (ex.materia && ex.materia.toLowerCase().includes(q)) ||
          (ex.content && cleanExamContent(ex.content).toLowerCase().includes(q))
        ),
        mockExams: dayData.mockExams.filter(me => 
          (me.title && me.title.toLowerCase().includes(q)) ||
          (me.subject && me.subject.toLowerCase().includes(q)) ||
          (me.description && me.description.toLowerCase().includes(q))
        ),
        userItems: dayData.userItems.filter(ui => 
          (ui.title && ui.title.toLowerCase().includes(q)) ||
          (ui.subject && ui.subject.toLowerCase().includes(q)) ||
          (ui.description && ui.description.toLowerCase().includes(q))
        )
      };
    }

    return dayData;
  }, [selectedDayStr, getEventsForDate, searchTerm]);

  // Formatted date string for selected day headline
  const selectedDayFormattedHeadline = useMemo(() => {
    if (!selectedDayStr) return '';
    try {
      const [y, m, d] = selectedDayStr.split('-').map(Number);
      const dateObj = new Date(y, m - 1, d);
      return new Intl.DateTimeFormat('pt-BR', { 
        weekday: 'long', 
        day: 'numeric', 
        month: 'long', 
        year: 'numeric' 
      }).format(dateObj);
    } catch {
      return selectedDayStr;
    }
  }, [selectedDayStr]);

  // All chronological items for the Agenda list view
  const allChronologicalItems = useMemo(() => {
    const list: Array<{
      id: string;
      title: string;
      category: 'prova' | 'simulado' | 'tarefa' | 'evento' | 'estudo' | 'lembrete';
      dateStr: string;
      timeStr?: string;
      subject?: string;
      description?: string;
      content?: string;
      teacherName?: string;
      completed?: boolean;
      priority?: string;
      rawObject: any;
    }> = [];

    effectiveExams.forEach(ex => {
      const d = extractDateStr(ex.exam_date || ex.date || ex.data_prova || ex.data);
      if (d) {
        list.push({
          id: ex.id || `ex-${ex.title}-${d}`,
          title: ex.title,
          category: 'prova',
          dateStr: d,
          timeStr: ex.exam_time || undefined,
          subject: ex.materia,
          content: cleanExamContent(ex.content),
          teacherName: ex.teacher_name,
          rawObject: ex
        });
      }
    });

    effectiveMockExams.forEach(me => {
      const rawDeadline = me.deadline || me.due_date || me.exam_date;
      const d = extractDateStr(rawDeadline);
      if (d) {
        list.push({
          id: me.id || `me-${me.title}-${d}`,
          title: me.title,
          category: 'simulado',
          dateStr: d,
          subject: me.subject,
          description: me.description,
          teacherName: me.teacher_name,
          rawObject: me
        });
      }
    });

    userItems.forEach(ui => {
      const d = extractDateStr(ui.date || ui.event_date);
      if (d) {
        list.push({
          id: ui.id,
          title: ui.title,
          category: ui.type,
          dateStr: d,
          timeStr: ui.time,
          subject: ui.subject,
          description: ui.description,
          completed: ui.completed,
          priority: ui.priority,
          rawObject: ui
        });
      }
    });

    let filtered = list;
    if (activeFilter === 'prova') filtered = filtered.filter(i => i.category === 'prova');
    if (activeFilter === 'simulado') filtered = filtered.filter(i => i.category === 'simulado');
    if (activeFilter === 'tarefa') filtered = filtered.filter(i => i.category === 'tarefa' || i.category === 'evento' || i.category === 'estudo' || i.category === 'lembrete');

    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase().trim();
      filtered = filtered.filter(i => 
        i.title.toLowerCase().includes(q) ||
        (i.subject && i.subject.toLowerCase().includes(q)) ||
        (i.description && i.description.toLowerCase().includes(q)) ||
        (i.content && i.content.toLowerCase().includes(q))
      );
    }

    return filtered.sort((a, b) => a.dateStr.localeCompare(b.dateStr));
  }, [effectiveExams, effectiveMockExams, userItems, activeFilter, searchTerm, extractDateStr]);

  // Group agenda items by date
  const agendaGroupedByDate = useMemo(() => {
    const groups: Record<string, typeof allChronologicalItems> = {};
    allChronologicalItems.forEach(item => {
      if (!groups[item.dateStr]) {
        groups[item.dateStr] = [];
      }
      groups[item.dateStr].push(item);
    });
    return Object.entries(groups).sort(([dateA], [dateB]) => dateA.localeCompare(dateB));
  }, [allChronologicalItems]);

  // Counts for filter pills
  const filterCounts = useMemo(() => {
    const currYearMonth = `${year}-${String(month + 1).padStart(2, '0')}`;
    let provas = 0, simulados = 0, tarefas = 0;

    effectiveExams.forEach(ex => {
      const d = extractDateStr(ex.exam_date || ex.date || ex.data_prova || ex.data);
      if (d && d.startsWith(currYearMonth)) provas++;
    });

    effectiveMockExams.forEach(me => {
      const rawDeadline = me.deadline || me.due_date || me.exam_date;
      const d = extractDateStr(rawDeadline);
      if (d && d.startsWith(currYearMonth)) simulados++;
    });

    userItems.forEach(ui => {
      const d = extractDateStr(ui.date || ui.event_date);
      if (d && d.startsWith(currYearMonth)) {
        tarefas++;
      }
    });

    return { all: provas + simulados + tarefas, provas, simulados, tarefas };
  }, [effectiveExams, effectiveMockExams, userItems, year, month, extractDateStr]);

  const selectedCount =
    ((activeFilter === 'all' || activeFilter === 'prova') ? selectedDayEvents.exams.length : 0) +
    ((activeFilter === 'all' || activeFilter === 'simulado') ? selectedDayEvents.mockExams.length : 0) +
    ((activeFilter === 'all' || activeFilter === 'tarefa') ? selectedDayEvents.userItems.length : 0);

  return (
    <div className="w-full min-h-full bg-black text-[#f2f5f4] pb-16">
      <div className="max-w-[1140px] mx-auto w-full flex flex-col gap-5">

        {/* 1. Header */}
        <header className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1.5 h-[24px] px-2.5 rounded-full bg-[rgba(46,230,200,0.1)] border border-[rgba(46,230,200,0.22)] text-[#2ee6c8] text-[11px] font-semibold">
              <span className="w-1.5 h-1.5 rounded-full bg-[#2ee6c8]" />
              Biologia · {userTurma ? `${userTurma} · ` : ''}{userRole === 'teacher' ? 'Docente' : 'Estudante'}
            </span>
            <h1 className="text-[26px] sm:text-[28px] font-bold tracking-[-0.025em] text-[#f2f5f4] leading-tight">
              Calendário Acadêmico
            </h1>
            <p className="text-[13px] text-[rgba(242,245,244,0.58)]">
              Cronograma organizado de provas, simulados e tarefas.
            </p>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            {/* Pill Search */}
            <div className="relative flex-1 sm:flex-none sm:w-[228px]">
              <Search className="w-3.5 h-3.5 text-[rgba(242,245,244,0.38)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                placeholder="Buscar prova, simulado..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full h-[38px] pl-9 pr-8 rounded-full bg-[#121514] border border-white/[0.08] text-[13px] text-[#f2f5f4] placeholder:text-[rgba(242,245,244,0.36)] outline-none focus:border-[rgba(46,230,200,0.5)] transition-colors"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[rgba(242,245,244,0.45)] hover:text-white p-0.5 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Novo Pill CTA */}
            <button
              type="button"
              onClick={() => {
                setNewItemDate(selectedDayStr);
                setIsModalOpen(true);
              }}
              className="h-[38px] px-4 rounded-full bg-[#2ee6c8] hover:bg-[#49eed3] text-[#03231b] font-semibold text-[13px] inline-flex items-center gap-1.5 transition active:scale-[0.98] cursor-pointer shrink-0"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>Novo</span>
            </button>
          </div>
        </header>

        {/* 2. Controls Bar: Sliding Segmented Toggle + Hoje + Filter Chips */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {/* Sliding Segmented Mês / Lista */}
            <div className="relative grid grid-cols-2 w-[168px] h-[34px] p-[3px] rounded-full bg-[#121514] border border-white/[0.08]">
              <span
                className={`absolute top-[3px] bottom-[3px] w-[calc(50%-3px)] rounded-full bg-[#1b1e1d] border border-white/[0.08] transition-transform duration-200 ${
                  viewMode === 'agenda' ? 'translate-x-[calc(100%+0px)]' : 'translate-x-0'
                }`}
                style={{ left: '3px' }}
              />
              <button
                type="button"
                onClick={() => setViewMode('month')}
                className={`relative z-10 text-[12px] font-semibold flex items-center justify-center gap-1.5 rounded-full transition-colors cursor-pointer ${
                  viewMode === 'month' ? 'text-[#f2f5f4]' : 'text-[rgba(242,245,244,0.52)] hover:text-[#f2f5f4]'
                }`}
              >
                <CalendarDays className="w-3.5 h-3.5 text-[#2ee6c8]" />
                <span>Mês</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('agenda')}
                className={`relative z-10 text-[12px] font-semibold flex items-center justify-center gap-1.5 rounded-full transition-colors cursor-pointer ${
                  viewMode === 'agenda' ? 'text-[#f2f5f4]' : 'text-[rgba(242,245,244,0.52)] hover:text-[#f2f5f4]'
                }`}
              >
                <CalendarClock className="w-3.5 h-3.5 text-[#2ee6c8]" />
                <span>Lista</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleGoToToday}
              className="h-[34px] px-3.5 rounded-full bg-[rgba(46,230,200,0.1)] hover:bg-[rgba(46,230,200,0.18)] border border-[rgba(46,230,200,0.22)] text-[#2ee6c8] text-[12px] font-semibold transition cursor-pointer"
            >
              Hoje
            </button>
          </div>

          {/* Filter Chips */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 md:pb-0">
            <button
              type="button"
              onClick={() => setActiveFilter('all')}
              className={`h-[32px] px-3 rounded-full text-[12px] font-medium border inline-flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
                activeFilter === 'all'
                  ? 'bg-[#f2f5f4] text-black border-[#f2f5f4] font-semibold'
                  : 'bg-[#121514] text-[rgba(242,245,244,0.68)] border-white/[0.08] hover:text-[#f2f5f4]'
              }`}
            >
              <span>Todos</span>
              <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono ${activeFilter === 'all' ? 'bg-black/15 text-black' : 'bg-white/[0.07] text-[rgba(242,245,244,0.6)]'}`}>
                {filterCounts.all}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveFilter('prova')}
              className={`h-[32px] px-3 rounded-full text-[12px] font-medium border inline-flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
                activeFilter === 'prova'
                  ? 'bg-[#f2f5f4] text-black border-[#f2f5f4] font-semibold'
                  : 'bg-[#121514] text-[rgba(242,245,244,0.68)] border-white/[0.08] hover:text-[#f2f5f4]'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
              <span>Provas</span>
              <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono ${activeFilter === 'prova' ? 'bg-black/15 text-black' : 'bg-white/[0.07] text-[rgba(242,245,244,0.6)]'}`}>
                {filterCounts.provas}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveFilter('simulado')}
              className={`h-[32px] px-3 rounded-full text-[12px] font-medium border inline-flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
                activeFilter === 'simulado'
                  ? 'bg-[#f2f5f4] text-black border-[#f2f5f4] font-semibold'
                  : 'bg-[#121514] text-[rgba(242,245,244,0.68)] border-white/[0.08] hover:text-[#f2f5f4]'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-[#2ee6c8]" />
              <span>Simulados</span>
              <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono ${activeFilter === 'simulado' ? 'bg-black/15 text-black' : 'bg-white/[0.07] text-[rgba(242,245,244,0.6)]'}`}>
                {filterCounts.simulados}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveFilter('tarefa')}
              className={`h-[32px] px-3 rounded-full text-[12px] font-medium border inline-flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
                activeFilter === 'tarefa'
                  ? 'bg-[#f2f5f4] text-black border-[#f2f5f4] font-semibold'
                  : 'bg-[#121514] text-[rgba(242,245,244,0.68)] border-white/[0.08] hover:text-[#f2f5f4]'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
              <span>Tarefas</span>
              <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono ${activeFilter === 'tarefa' ? 'bg-black/15 text-black' : 'bg-white/[0.07] text-[rgba(242,245,244,0.6)]'}`}>
                {filterCounts.tarefas}
              </span>
            </button>
          </div>
        </div>

        {/* 3. Main View Mode: Mês or Lista */}
        {viewMode === 'month' ? (
          <div className="grid grid-cols-1 lg:grid-cols-[1fr_316px] gap-4 items-start">

            {/* Left Card: Calendar Grid */}
            <section className="bg-[#121514] border border-white/[0.08] rounded-[24px] p-4 sm:p-5 pb-3.5">
              {/* Month Title & Orb Steppers */}
              <div className="flex items-center justify-between mb-4 px-1">
                <h2 className="text-[19px] sm:text-[21px] font-bold tracking-[-0.02em] text-[#f2f5f4]">
                  {monthNames[month]}{' '}
                  <span className="font-normal text-[rgba(242,245,244,0.38)]">de {year}</span>
                </h2>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handlePrevMonth}
                    className="w-8 h-8 rounded-full bg-[#1b1e1d] hover:bg-[#242827] border border-white/[0.08] text-[#f2f5f4] flex items-center justify-center transition cursor-pointer"
                    title="Mês anterior"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleNextMonth}
                    className="w-8 h-8 rounded-full bg-[#1b1e1d] hover:bg-[#242827] border border-white/[0.08] text-[#f2f5f4] flex items-center justify-center transition cursor-pointer"
                    title="Próximo mês"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Weekday Headers */}
              <div className="grid grid-cols-7 text-center mb-1.5">
                {weekDays.map((day, idx) => (
                  <span
                    key={day}
                    className={`text-[11px] font-semibold uppercase tracking-[0.04em] py-1.5 select-none ${
                      idx === 0 || idx === 6
                        ? 'text-[rgba(242,245,244,0.3)]'
                        : 'text-[rgba(242,245,244,0.5)]'
                    }`}
                  >
                    {day}
                  </span>
                ))}
              </div>

              {/* Rounded Day Cells */}
              <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
                {allCalendarDays.map((cell, idx) => {
                  const formattedMonth = String(cell.month + 1).padStart(2, '0');
                  const formattedDay = String(cell.day).padStart(2, '0');
                  const dateStr = `${cell.year}-${formattedMonth}-${formattedDay}`;

                  const isSelected = selectedDayStr === dateStr;
                  const isToday = (() => {
                    const today = new Date();
                    return (
                      today.getDate() === cell.day &&
                      today.getMonth() === cell.month &&
                      today.getFullYear() === cell.year
                    );
                  })();

                  const dayEvents = getEventsForDate(cell.year, cell.month, cell.day);
                  const showExams = activeFilter === 'all' || activeFilter === 'prova';
                  const showMocks = activeFilter === 'all' || activeFilter === 'simulado';
                  const showTasks = activeFilter === 'all' || activeFilter === 'tarefa';

                  const examsCount = showExams ? dayEvents.exams.length : 0;
                  const mocksCount = showMocks ? dayEvents.mockExams.length : 0;
                  const userItemsCount = showTasks ? dayEvents.userItems.length : 0;
                  const totalVisible = examsCount + mocksCount + userItemsCount;

                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setSelectedDayStr(dateStr)}
                      className={`h-[68px] sm:h-[78px] rounded-[16px] flex flex-col items-center pt-2 gap-1.5 transition cursor-pointer relative ${
                        !cell.isCurrentMonth
                          ? 'opacity-25 hover:opacity-50 text-[#f2f5f4]'
                          : isSelected && !isToday
                          ? 'bg-[rgba(46,230,200,0.08)] ring-1 ring-inset ring-[rgba(46,230,200,0.55)] text-[#f2f5f4]'
                          : isSelected && isToday
                          ? 'bg-[rgba(46,230,200,0.12)] ring-1 ring-inset ring-[rgba(46,230,200,0.45)] text-[#f2f5f4]'
                          : 'hover:bg-white/[0.04] text-[#f2f5f4]'
                      }`}
                    >
                      <span
                        className={`w-[28px] h-[28px] rounded-full text-[13px] flex items-center justify-center transition ${
                          isToday
                            ? 'bg-[#2ee6c8] text-[#03231b] font-bold'
                            : isSelected
                            ? 'text-[#2ee6c8] font-bold'
                            : 'font-medium text-[rgba(242,245,244,0.86)]'
                        }`}
                      >
                        {cell.day}
                      </span>

                      {cell.isCurrentMonth && totalVisible > 0 && (
                        <div className="flex items-center justify-center gap-1">
                          {examsCount > 0 && (
                            <span className="w-[5px] h-[5px] rounded-full bg-rose-400" title="Prova presencial" />
                          )}
                          {mocksCount > 0 && (
                            <span className="w-[5px] h-[5px] rounded-full bg-[#2ee6c8]" title="Simulado online" />
                          )}
                          {userItemsCount > 0 && (
                            <span className="w-[5px] h-[5px] rounded-full bg-amber-400" title="Tarefa / Estudo" />
                          )}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Footer Legend */}
              <div className="flex flex-wrap items-center justify-between gap-3 text-[11px] text-[rgba(242,245,244,0.5)] pt-3.5 mt-3.5 px-1 border-t border-white/[0.07]">
                <div className="flex items-center gap-4 flex-wrap">
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-rose-400" />
                    <span>Prova Presencial</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-[#2ee6c8]" />
                    <span>Simulado Online</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-amber-400" />
                    <span>Tarefa / Estudo</span>
                  </span>
                </div>
                <span className="text-[rgba(242,245,244,0.34)]">
                  Toque em um dia para ver detalhes
                </span>
              </div>
            </section>

            {/* Right Card: Atividades Agendadas */}
            <aside className="bg-[#121514] border border-white/[0.08] rounded-[24px] p-5 lg:sticky lg:top-6 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-[15px] font-bold text-[#f2f5f4]">
                      Atividades Agendadas
                    </h3>
                    <span className="h-[20px] px-2 rounded-full bg-white/[0.07] text-[rgba(242,245,244,0.7)] text-[10px] font-mono inline-flex items-center">
                      {selectedCount}
                    </span>
                  </div>
                  <p className="text-[12px] text-[rgba(242,245,244,0.5)] capitalize mt-0.5">
                    {selectedDayFormattedHeadline}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setNewItemDate(selectedDayStr);
                    setIsModalOpen(true);
                  }}
                  className="w-8 h-8 rounded-full bg-[#1b1e1d] hover:bg-[#242827] border border-white/[0.08] text-[#2ee6c8] flex items-center justify-center shrink-0 transition cursor-pointer"
                  title="Adicionar atividade nesta data"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>

              {selectedCount === 0 ? (
                <div className="space-y-3">
                  <div className="rounded-[18px] border border-dashed border-white/[0.12] px-4 py-8 text-center flex flex-col items-center gap-2.5">
                    <div className="w-10 h-10 rounded-full bg-[rgba(46,230,200,0.1)] border border-[rgba(46,230,200,0.22)] text-[#2ee6c8] flex items-center justify-center">
                      <CalendarCheck2 className="w-4 h-4" />
                    </div>
                    <p className="text-[13px] font-semibold text-[#f2f5f4]">
                      Dia livre por enquanto
                    </p>
                    <p className="text-[12px] text-[rgba(242,245,244,0.48)] leading-relaxed max-w-[210px]">
                      Nenhuma prova, simulado ou tarefa marcada para esta data.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setNewItemDate(selectedDayStr);
                      setIsModalOpen(true);
                    }}
                    className="w-full p-3.5 rounded-[16px] bg-[#1b1e1d] hover:bg-[#222625] border border-white/[0.07] text-left flex items-center justify-between gap-3 transition cursor-pointer"
                  >
                    <div className="min-w-0">
                      <span className="block text-[12px] font-semibold text-[#f2f5f4]">
                        Adicionar compromisso
                      </span>
                      <span className="block text-[11px] text-[rgba(242,245,244,0.46)] truncate mt-0.5 capitalize">
                        Para {selectedDayFormattedHeadline}
                      </span>
                    </div>
                    <span className="w-7 h-7 rounded-full bg-[#2ee6c8] text-[#03231b] flex items-center justify-center shrink-0">
                      <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                    </span>
                  </button>
                </div>
              ) : (
                <div className="flex flex-col gap-2.5 max-h-[540px] overflow-y-auto pr-0.5">
                  {/* Provas Presenciais */}
                  {(activeFilter === 'all' || activeFilter === 'prova') &&
                    selectedDayEvents.exams.map((ex, i) => {
                      const dateInfo = formatExamDateDisplay(ex, ex.exam_time, dbNotifs);
                      return (
                        <div
                          key={`ex-${i}`}
                          className="p-3.5 rounded-[16px] bg-[#1b1e1d] border border-white/[0.08] space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.04em] text-rose-300">
                              <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
                              Prova Presencial
                            </span>
                            <span className="text-[10px] font-mono text-[rgba(242,245,244,0.48)] flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              {dateInfo.fullFormatted || 'Horário de aula'}
                            </span>
                          </div>
                          <div>
                            <h4 className="text-[13px] font-bold text-[#f2f5f4] leading-snug">
                              {ex.title}
                            </h4>
                            {(ex.materia || ex.teacher_name) && (
                              <p className="text-[11px] text-[rgba(242,245,244,0.52)] mt-0.5">
                                {ex.materia}{ex.materia && ex.teacher_name ? ' · ' : ''}{ex.teacher_name ? `Prof. ${ex.teacher_name}` : ''}
                              </p>
                            )}
                            {ex.content && (
                              <p className="text-[11px] text-[rgba(242,245,244,0.68)] mt-1.5 leading-relaxed whitespace-pre-line">
                                {cleanExamContent(ex.content)}
                              </p>
                            )}
                            {ex.observations && cleanExamObservations(ex.observations) && (
                              <p className="text-[11px] text-[rgba(242,245,244,0.48)] italic mt-1">
                                "{cleanExamObservations(ex.observations)}"
                              </p>
                            )}
                          </div>
                          {onStudyForExam && (
                            <button
                              type="button"
                              onClick={() => onStudyForExam(ex.title, cleanExamContent(ex.content) || '')}
                              className="w-full h-[34px] rounded-full bg-[#2ee6c8] hover:bg-[#49eed3] text-[#03231b] text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
                            >
                              <Sparkles className="w-3.5 h-3.5" />
                              <span>Estudar com IA</span>
                            </button>
                          )}
                        </div>
                      );
                    })}

                  {/* Simulados Online */}
                  {(activeFilter === 'all' || activeFilter === 'simulado') &&
                    selectedDayEvents.mockExams.map((me, i) => {
                      const rawDeadline = me.deadline || me.due_date || me.exam_date;
                      const meDateInfo = rawDeadline ? formatExamDateDisplay(rawDeadline) : null;
                      return (
                        <div
                          key={`me-${i}`}
                          className="p-3.5 rounded-[16px] bg-[#1b1e1d] border border-white/[0.08] space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.04em] text-[#2ee6c8]">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#2ee6c8]" />
                              Simulado Online
                            </span>
                            <span className="text-[10px] font-mono text-[rgba(242,245,244,0.48)]">
                              {rawDeadline && meDateInfo?.fullFormatted ? meDateInfo.fullFormatted : 'Prazo livre'}
                            </span>
                          </div>
                          <div>
                            <h4 className="text-[13px] font-bold text-[#f2f5f4] leading-snug">
                              {me.title}
                            </h4>
                            {me.description && (
                              <p className="text-[11px] text-[rgba(242,245,244,0.65)] mt-1 leading-relaxed">
                                {me.description}
                              </p>
                            )}
                          </div>
                          {userRole === 'student' && onTakeMockExam && (
                            <button
                              type="button"
                              onClick={onTakeMockExam}
                              className="w-full h-[34px] rounded-full bg-[#2ee6c8] hover:bg-[#49eed3] text-[#03231b] text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
                            >
                              <span>Iniciar Simulado</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {userRole === 'teacher' && onViewResults && (
                            <button
                              type="button"
                              onClick={onViewResults}
                              className="w-full h-[34px] rounded-full bg-white/[0.08] hover:bg-white/[0.13] text-[#f2f5f4] text-[12px] font-semibold transition cursor-pointer"
                            >
                              Ver Resultados
                            </button>
                          )}
                        </div>
                      );
                    })}

                  {/* User Items */}
                  {(activeFilter === 'all' || activeFilter === 'tarefa') &&
                    selectedDayEvents.userItems.map((item) => {
                      const isTask = item.type === 'tarefa';
                      const isChecked = item.completed;
                      return (
                        <div
                          key={item.id}
                          className={`p-3.5 rounded-[16px] bg-[#1b1e1d] border border-white/[0.08] space-y-2 transition ${
                            isChecked ? 'opacity-55' : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              {isTask && (
                                <button
                                  type="button"
                                  onClick={() => handleToggleTaskCompleted(item.id)}
                                  className="text-[rgba(242,245,244,0.5)] hover:text-[#2ee6c8] transition cursor-pointer shrink-0"
                                >
                                  {isChecked ? (
                                    <CheckSquare className="w-4 h-4 text-[#2ee6c8]" />
                                  ) : (
                                    <Square className="w-4 h-4" />
                                  )}
                                </button>
                              )}
                              <span
                                className={`inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.04em] truncate ${
                                  isTask ? 'text-amber-300' : 'text-sky-300'
                                }`}
                              >
                                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${isTask ? 'bg-amber-400' : 'bg-sky-400'}`} />
                                {item.type}{item.subject ? ` · ${item.subject}` : ''}
                              </span>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {item.time && (
                                <span className="text-[10px] font-mono text-[rgba(242,245,244,0.48)]">
                                  {item.time}
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => requestDeleteUserItem(item)}
                                className="text-[rgba(242,245,244,0.4)] hover:text-rose-400 p-1 rounded-full hover:bg-white/[0.06] cursor-pointer transition"
                                title="Excluir"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          <div>
                            <h4 className={`text-[13px] font-bold text-[#f2f5f4] leading-snug ${isChecked ? 'line-through text-[rgba(242,245,244,0.45)]' : ''}`}>
                              {item.title}
                            </h4>
                            {item.description && (
                              <p className="text-[11px] text-[rgba(242,245,244,0.62)] mt-1 leading-relaxed">
                                {item.description}
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })}
                </div>
              )}
            </aside>
          </div>
        ) : (
          /* Agenda / Lista View */
          <div className="bg-[#121514] border border-white/[0.08] rounded-[24px] p-5 sm:p-6 space-y-6">
            <div className="flex items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
              <div>
                <h2 className="text-[17px] font-bold text-[#f2f5f4]">Cronograma Completo</h2>
                <p className="text-[12px] text-[rgba(242,245,244,0.5)] mt-0.5">
                  Todos os compromissos em ordem cronológica.
                </p>
              </div>
              <span className="h-[26px] px-3 rounded-full bg-white/[0.07] text-[rgba(242,245,244,0.68)] text-[11px] font-mono inline-flex items-center">
                {allChronologicalItems.length} registros
              </span>
            </div>

            {agendaGroupedByDate.length === 0 ? (
              <div className="py-14 text-center space-y-3 border border-dashed border-white/[0.12] rounded-[20px]">
                <div className="w-10 h-10 rounded-full bg-[rgba(46,230,200,0.1)] text-[#2ee6c8] flex items-center justify-center mx-auto">
                  <CalendarIcon className="w-4 h-4" />
                </div>
                <p className="text-[13px] font-semibold text-[#f2f5f4]">
                  Nenhum compromisso encontrado para os filtros atuais.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setActiveFilter('all');
                    setSearchTerm('');
                  }}
                  className="text-[12px] text-[#2ee6c8] hover:underline font-semibold cursor-pointer"
                >
                  Limpar filtros e busca
                </button>
              </div>
            ) : (
              <div className="space-y-6">
                {agendaGroupedByDate.map(([dateKey, items]) => {
                  let dateDisplay = dateKey;
                  try {
                    const [y, m, d] = dateKey.split('-').map(Number);
                    dateDisplay = new Intl.DateTimeFormat('pt-BR', {
                      weekday: 'short',
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric'
                    }).format(new Date(y, m - 1, d));
                  } catch {
                    // ignore
                  }

                  const isToday = new Date().toISOString().slice(0, 10) === dateKey;

                  return (
                    <div key={dateKey} className="space-y-3">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`text-[11px] font-mono font-semibold uppercase tracking-[0.04em] px-2.5 py-1 rounded-full ${
                            isToday
                              ? 'bg-[rgba(46,230,200,0.14)] text-[#2ee6c8] border border-[rgba(46,230,200,0.28)]'
                              : 'text-[rgba(242,245,244,0.52)] bg-white/[0.04]'
                          }`}
                        >
                          {dateDisplay} {isToday && '· Hoje'}
                        </span>
                        <div className="flex-1 h-px bg-white/[0.07]" />
                      </div>

                      <div className="flex flex-col gap-2.5">
                        {items.map((item) => (
                          <div
                            key={item.id}
                            className="w-full p-4 bg-[#1b1e1d] border border-white/[0.08] rounded-[18px] space-y-2.5 hover:border-white/[0.14] transition-colors"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <span
                                className={`inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase ${
                                  item.category === 'prova'
                                    ? 'text-rose-300'
                                    : item.category === 'simulado'
                                    ? 'text-[#2ee6c8]'
                                    : 'text-amber-300'
                                }`}
                              >
                                <span
                                  className={`w-2 h-2 rounded-full ${
                                    item.category === 'prova'
                                      ? 'bg-rose-400'
                                      : item.category === 'simulado'
                                      ? 'bg-[#2ee6c8]'
                                      : 'bg-amber-400'
                                  }`}
                                />
                                <span>{item.category} {item.subject ? `· ${item.subject}` : ''}</span>
                              </span>

                              {item.timeStr && (
                                <span className="font-mono text-[11px] text-[rgba(242,245,244,0.48)]">
                                  {item.timeStr}
                                </span>
                              )}
                            </div>

                            <h4 className="text-[15px] font-bold text-[#f2f5f4]">
                              {item.title}
                            </h4>

                            {item.description && (
                              <p className="text-[12px] text-[rgba(242,245,244,0.68)] leading-relaxed">
                                {item.description}
                              </p>
                            )}

                            {item.content && (
                              <p className="text-[12px] text-[rgba(242,245,244,0.68)] leading-relaxed">
                                {item.content}
                              </p>
                            )}

                            {item.category === 'prova' && onStudyForExam && (
                              <div className="pt-2.5 flex justify-end border-t border-white/[0.07]">
                                <button
                                  type="button"
                                  onClick={() => onStudyForExam(item.title, item.content || '')}
                                  className="h-[34px] px-4 bg-[#2ee6c8] hover:bg-[#49eed3] text-[#03231b] font-semibold rounded-full text-[12px] inline-flex items-center gap-1.5 cursor-pointer transition"
                                >
                                  <Sparkles className="w-3.5 h-3.5" />
                                  <span>Estudar com IA</span>
                                </button>
                              </div>
                            )}

                            {item.category === 'simulado' && userRole === 'student' && onTakeMockExam && (
                              <div className="pt-2.5 flex justify-end border-t border-white/[0.07]">
                                <button
                                  type="button"
                                  onClick={onTakeMockExam}
                                  className="h-[34px] px-4 bg-[#2ee6c8] hover:bg-[#49eed3] text-[#03231b] font-semibold rounded-full text-[12px] inline-flex items-center gap-1.5 cursor-pointer transition"
                                >
                                  <span>Iniciar Simulado</span>
                                  <ArrowRight className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}

                            {item.category === 'tarefa' && (
                              <div className="pt-2.5 flex items-center justify-between border-t border-white/[0.07]">
                                <button
                                  type="button"
                                  onClick={() => handleToggleTaskCompleted(item.id)}
                                  className="flex items-center gap-2 text-[12px] font-medium text-[rgba(242,245,244,0.75)] hover:text-[#2ee6c8] cursor-pointer transition"
                                >
                                  {item.completed ? (
                                    <>
                                      <CheckSquare className="w-4 h-4 text-[#2ee6c8]" />
                                      <span className="text-[rgba(242,245,244,0.4)] line-through">Concluída</span>
                                    </>
                                  ) : (
                                    <>
                                      <Square className="w-4 h-4" />
                                      <span>Concluir tarefa</span>
                                    </>
                                  )}
                                </button>

                                <button
                                  type="button"
                                  onClick={() => requestDeleteUserItem(item.rawObject)}
                                  className="text-[rgba(242,245,244,0.4)] hover:text-rose-400 p-1.5 cursor-pointer rounded-full hover:bg-white/[0.06] transition"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* 4. Modal: Criar Registro */}
        <AnimatePresence>
          {isModalOpen && (
            <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
              <motion.div
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.96 }}
                className="w-full max-w-lg bg-[#121514] border border-white/[0.1] rounded-[24px] p-5 sm:p-6 space-y-4 shadow-2xl relative"
              >
                <div className="flex items-center justify-between border-b border-white/[0.08] pb-3.5">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-[10px] bg-[rgba(46,230,200,0.12)] text-[#2ee6c8] flex items-center justify-center">
                      <Plus className="w-4 h-4" />
                    </div>
                    <h3 className="text-[15px] font-bold text-[#f2f5f4]">
                      Novo Registro na Agenda
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-[rgba(242,245,244,0.6)] hover:text-white flex items-center justify-center transition cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <form onSubmit={handleCreateItem} className="space-y-3.5">
                  <div>
                    <label className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[rgba(242,245,244,0.5)] block mb-1.5">
                      Tipo de Registro
                    </label>
                    <div className="grid grid-cols-4 gap-2">
                      {([
                        { id: 'tarefa', label: 'Tarefa', activeClass: 'bg-amber-500/20 border-amber-400/60 text-amber-200' },
                        { id: 'estudo', label: 'Estudo', activeClass: 'bg-[rgba(46,230,200,0.18)] border-[#2ee6c8]/60 text-[#2ee6c8]' },
                        { id: 'evento', label: 'Evento', activeClass: 'bg-sky-500/20 border-sky-400/60 text-sky-200' },
                        { id: 'lembrete', label: 'Lembrete', activeClass: 'bg-purple-500/20 border-purple-400/60 text-purple-200' }
                      ] as const).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setNewItemType(opt.id)}
                          className={`h-[36px] rounded-full border text-[12px] font-semibold transition cursor-pointer ${
                            newItemType === opt.id
                              ? opt.activeClass
                              : 'bg-[#1b1e1d] border-white/[0.08] text-[rgba(242,245,244,0.6)] hover:text-white'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[rgba(242,245,244,0.5)] block mb-1.5">
                      Título *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Ex: Revisar Bioquímica, Entregar lista..."
                      value={newItemTitle}
                      onChange={(e) => setNewItemTitle(e.target.value)}
                      className="w-full h-[40px] px-3.5 bg-[#1b1e1d] border border-white/[0.08] rounded-[14px] text-[13px] text-[#f2f5f4] placeholder:text-[rgba(242,245,244,0.32)] outline-none focus:border-[rgba(46,230,200,0.5)] transition-colors"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[rgba(242,245,244,0.5)] block mb-1.5">
                        Data *
                      </label>
                      <input
                        type="date"
                        required
                        value={newItemDate}
                        onChange={(e) => setNewItemDate(e.target.value)}
                        className="w-full h-[40px] px-3 bg-[#1b1e1d] border border-white/[0.08] rounded-[14px] text-[12px] text-[#f2f5f4] outline-none focus:border-[rgba(46,230,200,0.5)] font-mono"
                      />
                    </div>

                    <div>
                      <label className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[rgba(242,245,244,0.5)] block mb-1.5">
                        Horário
                      </label>
                      <input
                        type="time"
                        value={newItemTime}
                        onChange={(e) => setNewItemTime(e.target.value)}
                        className="w-full h-[40px] px-3 bg-[#1b1e1d] border border-white/[0.08] rounded-[14px] text-[12px] text-[#f2f5f4] outline-none focus:border-[rgba(46,230,200,0.5)] font-mono"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[rgba(242,245,244,0.5)] block mb-1.5">
                        Prioridade
                      </label>
                      <select
                        value={newItemPriority}
                        onChange={(e) => setNewItemPriority(e.target.value as any)}
                        className="w-full h-[40px] px-3 bg-[#1b1e1d] border border-white/[0.08] rounded-[14px] text-[12px] text-[#f2f5f4] outline-none focus:border-[rgba(46,230,200,0.5)]"
                      >
                        <option value="baixa">Baixa</option>
                        <option value="media">Média</option>
                        <option value="alta">Alta</option>
                      </select>
                    </div>

                    <div>
                      <label className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[rgba(242,245,244,0.5)] block mb-1.5">
                        Disciplina / Matéria
                      </label>
                      <input
                        type="text"
                        placeholder="Ex: Biologia..."
                        value={newItemSubject}
                        onChange={(e) => setNewItemSubject(e.target.value)}
                        className="w-full h-[40px] px-3 bg-[#1b1e1d] border border-white/[0.08] rounded-[14px] text-[12px] text-[#f2f5f4] placeholder:text-[rgba(242,245,244,0.32)] outline-none focus:border-[rgba(46,230,200,0.5)]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[rgba(242,245,244,0.5)] block mb-1.5">
                      Observações / Anotações
                    </label>
                    <textarea
                      rows={3}
                      placeholder="Detalhes adicionais..."
                      value={newItemDescription}
                      onChange={(e) => setNewItemDescription(e.target.value)}
                      className="w-full p-3 bg-[#1b1e1d] border border-white/[0.08] rounded-[14px] text-[12px] text-[#f2f5f4] placeholder:text-[rgba(242,245,244,0.32)] outline-none focus:border-[rgba(46,230,200,0.5)] resize-none leading-relaxed"
                    />
                  </div>

                  <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-white/[0.08]">
                    <button
                      type="button"
                      onClick={() => setIsModalOpen(false)}
                      className="h-[38px] px-5 bg-white/[0.07] hover:bg-white/[0.12] text-[#f2f5f4] text-[13px] font-semibold rounded-full transition-colors cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={!newItemTitle.trim() || !newItemDate.trim()}
                      className="h-[38px] px-5 bg-[#2ee6c8] hover:bg-[#49eed3] disabled:opacity-50 text-[#03231b] text-[13px] font-bold rounded-full transition cursor-pointer"
                    >
                      Salvar Registro
                    </button>
                  </div>
                </form>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* 5. Modal Confirmar Exclusão */}
        <AnimatePresence>
          {itemToDelete && (
            <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
              <motion.div
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.96 }}
                className="bg-[#121514] border border-white/[0.1] rounded-[24px] p-6 max-w-sm w-full space-y-4 shadow-2xl"
                role="alertdialog"
              >
                <div className="w-11 h-11 rounded-full bg-rose-500/15 border border-rose-500/25 flex items-center justify-center text-rose-400 mx-auto">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div className="text-center space-y-1">
                  <h3 className="text-[15px] font-bold text-[#f2f5f4]">
                    Remover compromisso?
                  </h3>
                  <p className="text-[12px] text-[rgba(242,245,244,0.58)] leading-relaxed">
                    Confirma a exclusão de <strong className="text-[#f2f5f4]">"{itemToDelete.title}"</strong> da sua agenda?
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setItemToDelete(null)}
                    className="h-[38px] rounded-full bg-white/[0.07] hover:bg-white/[0.12] text-[#f2f5f4] text-[13px] font-semibold cursor-pointer transition"
                  >
                    Voltar
                  </button>
                  <button
                    type="button"
                    onClick={confirmDeleteUserItem}
                    className="h-[38px] rounded-full bg-rose-500 hover:bg-rose-400 text-white text-[13px] font-bold cursor-pointer transition"
                  >
                    Remover
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* 6. Toast Feedback com Desfazer (Undo) */}
        <AnimatePresence>
          {toastFeedback && (
            <motion.div
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 15 }}
              className="fixed bottom-6 right-6 z-50 flex items-center gap-3 px-4 py-2.5 rounded-full border border-white/[0.1] bg-[#121514]/95 text-[#f2f5f4] shadow-2xl text-xs backdrop-blur-xl"
            >
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-[#2ee6c8]" />
                <span>{toastFeedback.message}</span>
              </div>

              {undoItem && (
                <button
                  type="button"
                  onClick={handleUndoDelete}
                  className="ml-1 px-3 py-1 bg-[#2ee6c8] hover:bg-[#49eed3] text-[#03231b] font-bold rounded-full text-xs flex items-center gap-1 cursor-pointer transition"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span>Desfazer</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setToastFeedback(null)}
                className="text-[rgba(242,245,244,0.45)] hover:text-white p-0.5 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

      </div>
    </div>
  );
}
