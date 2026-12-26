import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Archive,
  ArchiveRestore,
  Ban,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Eye,
  FileCode,
  FileSpreadsheet,
  FileText,
  Lock,
  MessageCircle,
  Pencil,
  Presentation,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
  X
} from 'lucide-react';
import { supabase } from '../supabase';
import { getStudentTeachers } from '../utils/studentTeachers';
import { censorProfanity } from '../utils/profanityFilter';
import { checkChatConsentDismissedInDb, setChatConsentDismissedInDb } from '../utils/profileDb';

export interface ChatContact {
  email: string;
  name: string;
  role: 'student' | 'teacher';
  turma: string;
  materia?: string;
  lastMessage?: string;
  lastMessageTime?: string;
  lastMessageTimestamp?: number;
  unreadCount?: number;
  isOnline?: boolean;
  lastSeenAt?: string;
}

export interface ChatMessage {
  id: string;
  sender_email: string;
  sender_name: string;
  sender_role: 'student' | 'teacher';
  receiver_email: string;
  receiver_name: string;
  receiver_role?: 'student' | 'teacher';
  content: string;
  attachment_url?: string;
  attachment_name?: string;
  attachment_type?: string;
  attachment_size?: string;
  turma_context?: string;
  is_read?: boolean;
  read_at?: string;
  created_at: string;
  reactions?: Record<string, string[]>;
  is_edited?: boolean;
}

export interface MonitoredConversationPair {
  pairKey: string;
  student1: {
    email: string;
    name: string;
    turma: string;
  };
  student2: {
    email: string;
    name: string;
    turma: string;
  };
  turma: string;
  messages: ChatMessage[];
  lastMessage: string;
  lastMessageTime: string;
}

interface ClassChatProps {
  currentUserEmail: string;
  currentUserName: string;
  currentUserRole: 'student' | 'teacher';
  userTurma?: string;
  userAnosLecionados?: string[];
  onBackToHome?: () => void;
  sidebarCollapsed?: boolean;
}

const EMOJI_LIST = [
  '😀', '😂', '😊', '😍', '🤔', '😅', '😮', '😢',
  '😡', '🙏', '👍', '👏', '🔥', '❤️', '🎉', '✨',
  '📚', '✏️', '🧪', '🔬', '🌱', '☀️', '🌙', '☕'
];

const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
const DELETED_MESSAGE_SENTINEL = '__ATHENAS_DELETED_MESSAGE__';
const LONG_MESSAGE_LIMIT = 350;

function isDeletedMessage(msg: Pick<ChatMessage, 'content'> & { is_deleted?: boolean }): boolean {
  return msg.is_deleted === true || msg.content === DELETED_MESSAGE_SENTINEL;
}

function getTruncatedMessage(text: string, limit = LONG_MESSAGE_LIMIT): { truncated: boolean; preview: string } {
  if (!text || text.length <= limit) {
    return { truncated: false, preview: text };
  }
  const searchStart = Math.max(0, limit - 60);
  const windowSlice = text.slice(searchStart, limit + 1);
  const lastSpaceInWindow = Math.max(
    windowSlice.lastIndexOf(' '),
    windowSlice.lastIndexOf('\n'),
    windowSlice.lastIndexOf('\t')
  );
  const cutIndex = lastSpaceInWindow > 0 ? searchStart + lastSpaceInWindow : limit;
  return {
    truncated: true,
    preview: `${text.slice(0, cutIndex).trimEnd()}…`
  };
}

function BubbleTail({ side }: { side: 'me' | 'them' }) {
  if (side === 'me') {
    return (
      <svg
        viewBox="0 0 12 18"
        aria-hidden="true"
        className="absolute -right-[6px] bottom-0 w-[12px] h-[18px] pointer-events-none select-none"
        style={{ zIndex: -1 }}
      >
        <path d="M0 0 C0 9 3 15 11.5 17.5 C6 17.5 1.8 15.8 0 13.2 Z" fill="#2ee6c8" />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 12 18"
      aria-hidden="true"
      className="absolute -left-[6px] bottom-0 w-[12px] h-[18px] pointer-events-none select-none"
      style={{ zIndex: -1 }}
    >
      <path d="M12 0 C12 9 9 15 0.5 17.5 C6 17.5 10.2 15.8 12 13.2 Z" fill="#26292a" />
    </svg>
  );
}

function getInitials(name: string): string {
  const clean = (name || '').trim();
  if (!clean) return '??';
  return clean.substring(0, 2).toUpperCase();
}

function getRoleChipLabel(contact: Pick<ChatContact, 'role' | 'materia' | 'turma'>): string {
  if (contact.role === 'teacher') {
    return `Prof. ${contact.materia || 'Biologia'}`;
  }
  const t = (contact.turma || '').trim();
  if (!t) return 'Aluno';
  return /^turma\s/i.test(t) ? t : `Turma ${t}`;
}

function getShortDisplayName(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'contato';
  if (parts[0].toLowerCase() === 'professora' || parts[0].toLowerCase() === 'professor' || parts[0].toLowerCase() === 'prof.' || parts[0].toLowerCase() === 'prof') {
    return parts.slice(0, 2).join(' ');
  }
  return parts[0];
}

function formatClockTime(isoString?: string): string {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (isNaN(d.getTime())) return isoString;
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function formatDateSeparator(isoString?: string): { boldPart: string; timePart: string } {
  if (!isoString) return { boldPart: 'Hoje', timePart: '' };
  const d = new Date(isoString);
  if (isNaN(d.getTime())) return { boldPart: 'Hoje', timePart: '' };
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfTarget) / 86400000);
  const timePart = formatClockTime(isoString);
  if (diffDays === 0) return { boldPart: 'Hoje', timePart };
  if (diffDays === 1) return { boldPart: 'Ontem', timePart };
  const formattedDate = d.toLocaleDateString('pt-BR', {
    weekday: 'long',
    day: 'numeric',
    month: 'short'
  });
  return { boldPart: formattedDate, timePart };
}

function shouldShowDateSeparator(prev?: { created_at?: string }, curr?: { created_at?: string }): boolean {
  if (!prev || !curr?.created_at) return true;
  if (!isSameCalendarDay(prev.created_at, curr.created_at)) return true;
  const tp = new Date(prev.created_at || '').getTime();
  const tc = new Date(curr.created_at).getTime();
  if (isNaN(tp) || isNaN(tc)) return false;
  return Math.abs(tc - tp) >= 60 * 60 * 1000;
}

function isSameCalendarDay(a?: string, b?: string): boolean {
  if (!a || !b) return false;
  const da = new Date(a);
  const db = new Date(b);
  if (isNaN(da.getTime()) || isNaN(db.getTime())) return true;
  return da.getFullYear() === db.getFullYear() && da.getMonth() === db.getMonth() && da.getDate() === db.getDate();
}

function formatFileSize(bytes: number): string {
  const kb = bytes / 1024;
  return kb > 1024
    ? `${(kb / 1024).toFixed(1).replace('.', ',')} MB`
    : `${Math.max(1, Math.round(kb))} KB`;
}

function parseAnosLecionados(val: any): string[] {
  if (!val) return [];
  if (Array.isArray(val)) return val.map(s => String(s).trim()).filter(Boolean);
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) return parsed.map(s => String(s).trim()).filter(Boolean);
      } catch {
        // ignore
      }
    }
    return trimmed.split(',').map(s => s.trim()).filter(Boolean);
  }
  return [];
}

function parseStudentEmails(val: any): string[] {
  if (!val) return [];
  if (Array.isArray(val)) return val.map(s => String(s).toLowerCase().trim()).filter(Boolean);
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) return parsed.map(s => String(s).toLowerCase().trim()).filter(Boolean);
      } catch {
        // ignore
      }
    }
    return trimmed.split(',').map(s => s.toLowerCase().trim()).filter(Boolean);
  }
  return [];
}

function cleanTurma(t: string | null | undefined): string {
  if (!t) return '';
  return String(t).toLowerCase().replace(/\s+/g, '').replace(/[º°ª]/g, '').trim();
}

function normalizeTurmaToken(t: string | null | undefined): string {
  if (!t) return '';
  return String(t)
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[º°ª\s\-_()]/g, '')
    .trim();
}

function areTurmasMatching(t1: string | null | undefined, t2: string | null | undefined): boolean {
  if (!t1 || !t2) return false;
  const n1 = normalizeTurmaToken(t1);
  const n2 = normalizeTurmaToken(t2);
  if (!n1 || !n2) return false;
  if (n1 === n2) return true;
  if (n1.includes(n2) || n2.includes(n1)) return true;

  const extractCohort = (str: string) => {
    const match = str.match(/([0-9]+[a-z]?)/i);
    return match ? match[1].toLowerCase() : null;
  };
  const c1 = extractCohort(n1);
  const c2 = extractCohort(n2);
  if (c1 && c2 && c1 === c2) return true;

  return false;
}

function isMessageAttachmentImage(msg: Pick<ChatMessage, 'attachment_url' | 'attachment_type'>): boolean {
  if (!msg.attachment_url) return false;
  if (msg.attachment_type === 'image') return true;
  return msg.attachment_url.startsWith('data:image/');
}

function FileMiniIcon({ className = 'w-[17px] h-[17px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
    </svg>
  );
}

function BellOffIcon({ className = 'w-[13px] h-[13px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M8.7 3A6 6 0 0 1 18 8c0 7 3 9 3 9H9" />
      <path d="M6.3 6.3C6.1 7.2 6 8.1 6 9c0 7-3 9-3 9h14" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
      <path d="m2 2 20 20" />
    </svg>
  );
}

function ReadStatusLabel({ isRead, readTime }: { isRead?: boolean; readTime?: string }) {
  const [displayState, setDisplayState] = useState<'delivered' | 'read'>(isRead ? 'read' : 'delivered');
  const [swapping, setSwapping] = useState(false);

  useEffect(() => {
    const nextState: 'delivered' | 'read' = isRead ? 'read' : 'delivered';
    if (nextState === displayState) return;
    setSwapping(true);
    const t = setTimeout(() => {
      setDisplayState(nextState);
      setSwapping(false);
    }, 180);
    return () => clearTimeout(t);
  }, [isRead, displayState]);

  return (
    <p className="self-end text-[12px] text-[#6E6E76] min-h-[17px] pr-1 mt-1 select-none">
      <span
        className={`inline-block transition-all duration-[350ms] ac-ios-ease ${
          swapping ? 'opacity-0 -translate-y-1' : 'opacity-100 translate-y-0'
        }`}
      >
        {displayState === 'read' ? (
          <>
            <b className="font-semibold text-[#9A9AA2]">Lido</b>
            {readTime ? ` às ${readTime}` : ''}
          </>
        ) : (
          'Entregue'
        )}
      </span>
    </p>
  );
}

interface SwipeConversationRowProps {
  contact: ChatContact;
  isSelected: boolean;
  isLast: boolean;
  useAlt: boolean;
  muted: boolean;
  isArchivedView: boolean;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: () => void;
  onArchiveAction: () => void;
  onDeleteAction: () => void;
}

function SwipeConversationRow({
  contact,
  isSelected,
  isLast,
  useAlt,
  muted,
  isArchivedView,
  isOpen,
  onOpenChange,
  onSelect,
  onArchiveAction,
  onDeleteAction
}: SwipeConversationRowProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const startXRef = useRef(0);
  const baseOffsetRef = useRef(0);
  const currentDxRef = useRef(0);
  const movedRef = useRef(false);
  const [swiping, setSwiping] = useState(false);
  const [collapsing, setCollapsing] = useState(false);

  const LIMIT = -156;

  useEffect(() => {
    const row = rowRef.current;
    if (!row || draggingRef.current) return;
    const target = isOpen ? LIMIT : 0;
    currentDxRef.current = target;
    row.style.transition = 'transform 0.4s cubic-bezier(0.32, 0.72, 0, 1)';
    row.style.transform = `translateX(${target}px)`;
    if (!isOpen) {
      const t = setTimeout(() => setSwiping(false), 400);
      return () => clearTimeout(t);
    }
    setSwiping(true);
  }, [isOpen]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    draggingRef.current = true;
    movedRef.current = false;
    baseOffsetRef.current = isOpen ? LIMIT : 0;
    startXRef.current = e.clientX - baseOffsetRef.current;
    currentDxRef.current = baseOffsetRef.current;
    const row = rowRef.current;
    if (row) row.style.transition = 'none';
    setSwiping(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const rawDx = e.clientX - startXRef.current;
    if (Math.abs(rawDx - baseOffsetRef.current) > 6) {
      movedRef.current = true;
    }
    const dx = Math.max(LIMIT - 24, Math.min(0, rawDx));
    currentDxRef.current = dx;
    const row = rowRef.current;
    if (row) row.style.transform = `translateX(${dx}px)`;
  };

  const handlePointerEnd = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    const shouldOpen = currentDxRef.current < LIMIT / 2;
    const row = rowRef.current;
    if (row) {
      row.style.transition = 'transform 0.4s cubic-bezier(0.32, 0.72, 0, 1)';
      row.style.transform = `translateX(${shouldOpen ? LIMIT : 0}px)`;
    }
    currentDxRef.current = shouldOpen ? LIMIT : 0;
    onOpenChange(shouldOpen);
    if (!shouldOpen) {
      setTimeout(() => setSwiping(false), 400);
    }
    if (!movedRef.current) {
      if (isOpen) {
        onOpenChange(false);
      } else {
        onSelect();
      }
    }
  };

  const triggerCollapse = (cb: () => void) => {
    const wrap = wrapRef.current;
    if (!wrap || collapsing) return;
    setCollapsing(true);
    wrap.style.height = `${wrap.offsetHeight}px`;
    requestAnimationFrame(() => {
      wrap.classList.add('ac-swipe-row-gone');
      wrap.style.height = '0px';
      setTimeout(() => {
        onOpenChange(false);
        cb();
        if (wrap) {
          wrap.classList.remove('ac-swipe-row-gone');
          wrap.style.height = '';
        }
        setCollapsing(false);
      }, 300);
    });
  };

  const hasUnread = Boolean(contact.unreadCount && contact.unreadCount > 0);
  const previewText = contact.lastMessage
    ? censorProfanity(contact.lastMessage).censoredText
    : getRoleChipLabel(contact);

  return (
    <div
      ref={wrapRef}
      className="relative overflow-hidden rounded-[14px]"
    >
      {/* Revealed swipe actions */}
      <div
        className={`absolute inset-0 flex justify-end ${swiping || isOpen ? 'visible' : 'invisible pointer-events-none'}`}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            triggerCollapse(onArchiveAction);
          }}
          className="w-[78px] border-0 cursor-pointer text-white text-[12px] font-semibold flex flex-col items-center justify-center gap-1 bg-[#48484D] hover:bg-[#57575d] transition-colors"
        >
          {isArchivedView ? (
            <>
              <ArchiveRestore className="w-[17px] h-[17px]" />
              <span>Voltar</span>
            </>
          ) : (
            <>
              <Archive className="w-[17px] h-[17px]" />
              <span>Arquivar</span>
            </>
          )}
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            triggerCollapse(onDeleteAction);
          }}
          className="w-[78px] border-0 cursor-pointer text-white text-[12px] font-semibold flex flex-col items-center justify-center gap-1 bg-[#FF453A] hover:bg-[#ff5e54] transition-colors"
        >
          <Trash2 className="w-[17px] h-[17px]" />
          <span>Apagar</span>
        </button>
      </div>

      {/* Foreground draggable row */}
      <div
        ref={rowRef}
        role="button"
        tabIndex={0}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect();
          }
        }}
        className={`relative flex items-center gap-3 px-2.5 py-2.5 select-none touch-pan-y will-change-transform cursor-pointer transition-colors ${
          isSelected ? 'bg-[#152420]' : 'bg-black hover:bg-[#0d0f0e]'
        }`}
      >
        <span
          className={`w-[42px] h-[42px] rounded-full shrink-0 grid place-items-center text-[13.5px] font-bold select-none ${
            useAlt ? 'bg-[#3ec6e0] text-[#04222b]' : 'bg-[#2ee6c8] text-[#03231b]'
          }`}
        >
          {getInitials(contact.name)}
        </span>

        <span
          className={`flex-1 min-w-0 py-0.5 ${
            isLast ? '' : 'border-b border-white/[0.07] pb-2.5 -mb-2.5'
          }`}
        >
          <span className="flex items-baseline justify-between gap-2">
            <span className="text-[15px] font-semibold tracking-[-0.01em] truncate text-[#f5f5f7] flex items-center gap-1.5 min-w-0">
              <span className="truncate">{contact.name}</span>
              {muted && (
                <span className="text-[#6E6E76] shrink-0" title="Silenciado">
                  <BellOffIcon className="w-[11px] h-[11px]" />
                </span>
              )}
            </span>
            <span className="inline-flex items-center gap-0.5 text-[12px] text-[#6E6E76] shrink-0 tabular-nums">
              {contact.lastMessageTime && <span>{contact.lastMessageTime}</span>}
              <ChevronRight className="w-[12px] h-[12px] opacity-60" />
            </span>
          </span>
          <span className="flex items-center gap-2 mt-[1px]">
            <span
              className={`flex-1 min-w-0 text-[13.5px] truncate ${
                hasUnread ? 'text-[#e8e8ec] font-medium' : 'text-[#9a9aa2]'
              }`}
            >
              {previewText}
            </span>
            {hasUnread && (
              <span className="min-w-[20px] h-[20px] px-1.5 rounded-full bg-[#0FBF8F] text-white text-[11px] font-bold inline-flex items-center justify-center tabular-nums shrink-0">
                {contact.unreadCount! > 99 ? '99+' : contact.unreadCount}
              </span>
            )}
          </span>
        </span>
      </div>
    </div>
  );
}

interface ProfileSlideSheetProps {
  open: boolean;
  contact: ChatContact | null;
  isAlt: boolean;
  messageCount: number;
  muted: boolean;
  onClose: () => void;
  onFocusComposer: () => void;
  onToggleMute: () => void;
  onOpenSearch: () => void;
}

function ProfileSlideSheet({
  open,
  contact,
  isAlt,
  messageCount,
  muted,
  onClose,
  onFocusComposer,
  onToggleMute,
  onOpenSearch
}: ProfileSlideSheetProps) {
  const dragStartYRef = useRef<number | null>(null);
  const [dragOffsetY, setDragOffsetY] = useState(0);

  useEffect(() => {
    if (!open) setDragOffsetY(0);
  }, [open]);

  if (!contact) return null;

  const handleDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    dragStartYRef.current = e.clientY;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handleDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartYRef.current === null) return;
    const dy = Math.max(0, e.clientY - dragStartYRef.current);
    setDragOffsetY(dy);
  };

  const handleDragEnd = () => {
    if (dragStartYRef.current === null) return;
    const shouldClose = dragOffsetY > 95;
    dragStartYRef.current = null;
    setDragOffsetY(0);
    if (shouldClose) onClose();
  };

  const roleSubtitle = contact.role === 'teacher'
    ? 'Professor de Biologia'
    : 'Aluno(a) · Biologia';

  return (
    <div
      className={`absolute inset-0 z-40 overflow-hidden ${
        open ? 'pointer-events-auto' : 'pointer-events-none'
      }`}
      aria-hidden={!open}
    >
      {/* Dimming backdrop inside chat panel */}
      <div
        onClick={onClose}
        className={`absolute inset-0 bg-black/55 transition-opacity duration-[400ms] ac-ios-ease ${
          open ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* Slide-up iOS sheet */}
      <section
        role="dialog"
        aria-modal="true"
        aria-label={`Perfil de ${contact.name}`}
        style={{
          transform: open ? `translateY(${dragOffsetY}px)` : 'translateY(103%)',
          transition: dragStartYRef.current !== null
            ? 'none'
            : 'transform 0.5s cubic-bezier(0.32, 0.72, 0, 1), visibility 0s linear ' + (open ? '0s' : '0.5s')
        }}
        className={`absolute left-0 right-0 bottom-0 z-10 bg-[#1C1C1F] rounded-t-[26px] border-t border-white/[0.08] px-[22px] pt-2.5 pb-6 max-h-[85%] overflow-y-auto ac-scroll ${
          open ? 'visible' : 'invisible'
        }`}
      >
        {/* Drag grabber handle */}
        <div
          onPointerDown={handleDragStart}
          onPointerMove={handleDragMove}
          onPointerUp={handleDragEnd}
          onPointerCancel={handleDragEnd}
          className="pt-1 pb-4 cursor-grab active:cursor-grabbing touch-none"
        >
          <div className="w-[38px] h-[5px] rounded-full bg-[#48484D] mx-auto" />
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar perfil"
          className="absolute top-3.5 right-3.5 w-9 h-9 rounded-full bg-[#2C2C30] hover:bg-[#36363b] text-[#9a9aa2] hover:text-white grid place-items-center transition-colors cursor-pointer"
        >
          <X className="w-[15px] h-[15px]" />
        </button>

        {/* Identity */}
        <div className="flex flex-col items-center text-center gap-1">
          <span
            className={`w-[76px] h-[76px] rounded-full grid place-items-center text-[26px] font-bold select-none ${
              isAlt ? 'bg-[#3ec6e0] text-[#04222b]' : 'bg-gradient-to-br from-[#3df0b4] to-[#0fbf8f] text-[#03251a]'
            }`}
          >
            {getInitials(contact.name)}
          </span>
          <h2 className="text-[20px] font-bold tracking-[-0.015em] text-[#f5f5f7] mt-2 leading-tight">
            {contact.name}
          </h2>
          <p className="text-[13px] text-[#9a9aa2]">{roleSubtitle}</p>
          <span className="mt-1.5 text-[11px] font-semibold text-[#2ee6a8] bg-[rgba(46,230,168,0.12)] border border-[rgba(46,230,168,0.3)] px-2.5 py-[3px] rounded-full">
            {getRoleChipLabel(contact)}
          </span>
        </div>

        {/* 3 Action buttons */}
        <div className="grid grid-cols-3 gap-2.5 mt-5 mb-1.5">
          <button
            type="button"
            onClick={() => {
              onClose();
              onFocusComposer();
            }}
            className="bg-[#2C2C30] hover:bg-[#36363b] border-0 rounded-[14px] text-[#f5f5f7] cursor-pointer text-[12.5px] font-semibold py-3 px-1 min-h-[64px] flex flex-col items-center justify-center gap-1.5 transition-colors"
          >
            <MessageCircle className="w-[19px] h-[19px] text-[#2ee6a8]" />
            <span>Mensagem</span>
          </button>
          <button
            type="button"
            onClick={onToggleMute}
            className="bg-[#2C2C30] hover:bg-[#36363b] border-0 rounded-[14px] text-[#f5f5f7] cursor-pointer text-[12.5px] font-semibold py-3 px-1 min-h-[64px] flex flex-col items-center justify-center gap-1.5 transition-colors"
          >
            <BellOffIcon className="w-[19px] h-[19px] text-[#2ee6a8]" />
            <span>{muted ? 'Ativar' : 'Silenciar'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenSearch();
            }}
            className="bg-[#2C2C30] hover:bg-[#36363b] border-0 rounded-[14px] text-[#f5f5f7] cursor-pointer text-[12.5px] font-semibold py-3 px-1 min-h-[64px] flex flex-col items-center justify-center gap-1.5 transition-colors"
          >
            <Search className="w-[19px] h-[19px] text-[#2ee6a8]" />
            <span>Buscar</span>
          </button>
        </div>

        {/* Grouped real info list */}
        <div className="mt-3.5 bg-[#2C2C30] rounded-[14px] overflow-hidden">
          <div className="flex justify-between gap-3.5 px-[15px] py-3 text-[13.5px] border-b border-white/[0.06]">
            <span className="text-[#9a9aa2]">Disciplina</span>
            <span className="font-medium text-[#f5f5f7] text-right">Biologia</span>
          </div>
          {contact.turma && (
            <div className="flex justify-between gap-3.5 px-[15px] py-3 text-[13.5px] border-b border-white/[0.06]">
              <span className="text-[#9a9aa2]">Turma</span>
              <span className="font-medium text-[#f5f5f7] text-right">{contact.turma}</span>
            </div>
          )}
          <div className="flex justify-between gap-3.5 px-[15px] py-3 text-[13.5px] border-b border-white/[0.06]">
            <span className="text-[#9a9aa2]">Mensagens</span>
            <span className="font-medium text-[#f5f5f7] text-right tabular-nums">{messageCount}</span>
          </div>
          <div className="flex justify-between gap-3.5 px-[15px] py-3 text-[13.5px] border-b border-white/[0.06]">
            <span className="text-[#9a9aa2]">Notificações</span>
            <span className="font-medium text-[#f5f5f7] text-right">{muted ? 'Silenciadas' : 'Ativadas'}</span>
          </div>
          <div className="flex justify-between gap-3.5 px-[15px] py-3 text-[13.5px]">
            <span className="text-[#9a9aa2]">E-mail</span>
            <span className="font-medium text-[#f5f5f7] text-right truncate max-w-[65%]">{contact.email}</span>
          </div>
        </div>
      </section>
    </div>
  );
}

export default function ClassChat({
  currentUserEmail,
  currentUserName,
  currentUserRole,
  userTurma = '',
  userAnosLecionados = [],
  onBackToHome,
  sidebarCollapsed = false
}: ClassChatProps) {
  const myEmailLower = currentUserEmail.toLowerCase().trim();

  // Student Consent Modal states
  const [showConsentModal, setShowConsentModal] = useState<boolean>(false);
  const [checkingConsent, setCheckingConsent] = useState<boolean>(currentUserRole === 'student');
  const [dontShowAgain, setDontShowAgain] = useState<boolean>(false);

  // Profanity warning alert state
  const [showProfanityAlert, setShowProfanityAlert] = useState<boolean>(false);
  const profanityTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (currentUserRole !== 'student') {
      setCheckingConsent(false);
      return;
    }

    let isMounted = true;
    async function verifyConsent() {
      try {
        const isDismissed = await checkChatConsentDismissedInDb(myEmailLower);
        if (isMounted) {
          setShowConsentModal(!isDismissed);
          setCheckingConsent(false);
        }
      } catch {
        if (isMounted) {
          setShowConsentModal(true);
          setCheckingConsent(false);
        }
      }
    }

    verifyConsent();
    return () => { isMounted = false; };
  }, [currentUserRole, myEmailLower]);

  const [resolvedTaughtClasses, setResolvedTaughtClasses] = useState<string[]>(() => parseAnosLecionados(userAnosLecionados));
  const [resolvedStudentTurma, setResolvedStudentTurma] = useState<string>(userTurma || '');

  const [activeContact, setActiveContact] = useState<ChatContact | null>(null);
  const [contacts, setContacts] = useState<ChatContact[]>([]);
  const [loadingContacts, setLoadingContacts] = useState(true);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);

  const [messageInput, setMessageInput] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [contactFilter, setContactFilter] = useState<'todos' | 'alunos' | 'professores'>('todos');

  // Popovers & Sheets matching HTML design
  const [openPop, setOpenPop] = useState<'attach' | 'emoji' | 'more' | null>(null);
  const [activeSheet, setActiveSheet] = useState<'new' | 'profile' | null>(null);
  const [sheetSearch, setSheetSearch] = useState('');

  // Muted contacts persisted per user
  const muteStorageKey = `athenas_chat_muted_${myEmailLower}`;
  const [mutedEmails, setMutedEmails] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(muteStorageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  });

  useEffect(() => {
    try {
      localStorage.setItem(muteStorageKey, JSON.stringify(mutedEmails));
    } catch {
      // ignore
    }
  }, [mutedEmails, muteStorageKey]);

  const isContactMuted = useCallback(
    (email?: string) => !!email && mutedEmails.includes(email.toLowerCase().trim()),
    [mutedEmails]
  );

  // Archived conversations persisted per user
  const archiveStorageKey = `athenas_chat_archived_${myEmailLower}`;
  const [archivedEmails, setArchivedEmails] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(archiveStorageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  });
  const [showArchivedFolder, setShowArchivedFolder] = useState(false);
  const [swipedEmail, setSwipedEmail] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(archiveStorageKey, JSON.stringify(archivedEmails));
    } catch {
      // ignore
    }
  }, [archivedEmails, archiveStorageKey]);

  // Track read timestamps observed live (so "Lido às HH:MM" is real)
  const readAtStorageKey = `athenas_chat_read_at_${myEmailLower}`;
  const [readAtMap, setReadAtMap] = useState<Record<string, string>>(() => {
    try {
      const saved = localStorage.getItem(readAtStorageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {
      // ignore
    }
    return {};
  });

  useEffect(() => {
    try {
      localStorage.setItem(readAtStorageKey, JSON.stringify(readAtMap));
    } catch {
      // ignore
    }
  }, [readAtMap, readAtStorageKey]);

  // Track message IDs sent in this session for iMessage pop animation
  const animatedMessageIdsRef = useRef<Set<string>>(new Set());

  // In-conversation search state (opened from Profile Sheet "Buscar")
  const [inChatSearchOpen, setInChatSearchOpen] = useState(false);
  const [inChatSearchQuery, setInChatSearchQuery] = useState('');
  const [inChatSearchMatchIdx, setInChatSearchMatchIdx] = useState(0);
  const inChatSearchInputRef = useRef<HTMLInputElement>(null);
  const messageNodeRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Toast notification state
  const [toastState, setToastState] = useState<{
    show: boolean;
    text: string;
    actionLabel?: string;
    onAction?: () => void;
  }>({ show: false, text: '' });
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hideToast = useCallback(() => {
    setToastState(prev => ({ ...prev, show: false }));
  }, []);

  const showToast = useCallback((text: string, actionLabel?: string, onAction?: () => void) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastState({ show: true, text, actionLabel, onAction });
    toastTimerRef.current = setTimeout(() => {
      setToastState(prev => ({ ...prev, show: false }));
    }, 4200);
  }, []);

  // Teacher Monitoring Mode state
  const [isMonitoringMode, setIsMonitoringMode] = useState(false);
  const [monitoredPairs, setMonitoredPairs] = useState<MonitoredConversationPair[]>([]);
  const [activeMonitoredPairKey, setActiveMonitoredPairKey] = useState<string | null>(null);
  const [loadingMonitored, setLoadingMonitored] = useState(false);
  const [monitoredSearchTerm, setMonitoredSearchTerm] = useState('');
  const [monitoredTurmaFilter, setMonitoredTurmaFilter] = useState<string>('todas');

  // File upload state
  const [selectedFile, setSelectedFile] = useState<{
    file: File;
    previewUrl?: string;
    type: 'image' | 'pdf' | 'docx' | 'pptx' | 'xlsx' | 'archive' | 'file';
    sizeFormatted: string;
  } | null>(null);

  const [viewingImage, setViewingImage] = useState<string | null>(null);
  const [mobileShowSidebar, setMobileShowSidebar] = useState(true);

  const activeContactEmailRef = useRef<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileModeRef = useRef<'photo' | 'file'>('photo');

  // Message options menu, editing, reactions, expanded long messages
  const [activeMenuMessageId, setActiveMenuMessageId] = useState<string | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const draftBeforeEditRef = useRef<string>('');
  const [expandedMessageIds, setExpandedMessageIds] = useState<Set<string>>(() => new Set());

  const toggleExpandMessage = useCallback((msgId: string) => {
    setExpandedMessageIds(prev => {
      const next = new Set(prev);
      if (next.has(msgId)) next.delete(msgId);
      else next.add(msgId);
      return next;
    });
  }, []);

  // Close popovers / sheets / message menus on outside click or Escape
  useEffect(() => {
    const handleDocClick = () => {
      setOpenPop(null);
      setActiveMenuMessageId(null);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenPop(null);
        setActiveSheet(null);
        setActiveMenuMessageId(null);
        setViewingImage(null);
      }
    };
    document.addEventListener('click', handleDocClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('click', handleDocClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (profanityTimerRef.current) clearTimeout(profanityTimerRef.current);
      if (pendingClearTimerRef.current) clearTimeout(pendingClearTimerRef.current);
    };
  }, []);

  // Auto-resize composer textarea
  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 110)}px`;
  }, [messageInput]);

  // Mark conversation as read helper (stores exact read_at timestamp with safe DB fallback)
  const markConversationAsRead = useCallback(async (contactEmail: string) => {
    if (!contactEmail || !myEmailLower) return;
    const cEmail = contactEmail.toLowerCase().trim();
    const nowIso = new Date().toISOString();

    setContacts(prev => prev.map(c =>
      c.email.toLowerCase().trim() === cEmail ? { ...c, unreadCount: 0 } : c
    ));

    setMessages(prev => prev.map(m => {
      if ((m.sender_email || '').toLowerCase().trim() === cEmail && (m.receiver_email || '').toLowerCase().trim() === myEmailLower) {
        return { ...m, is_read: true, read_at: m.read_at || nowIso };
      }
      return m;
    }));

    try {
      const storageKey = `athenas_chat_${[myEmailLower, cEmail].sort().join('_')}`;
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const updated = parsed.map((m: any) => {
            if ((m.sender_email || '').toLowerCase().trim() === cEmail && (m.receiver_email || '').toLowerCase().trim() === myEmailLower) {
              return { ...m, is_read: true, read_at: m.read_at || nowIso };
            }
            return m;
          });
          localStorage.setItem(storageKey, JSON.stringify(updated));
        }
      }
    } catch {
      // ignore
    }

    try {
      const res1 = await supabase
        .from('direct_messages')
        .update({ is_read: true, read_at: nowIso })
        .ilike('sender_email', cEmail)
        .ilike('receiver_email', myEmailLower)
        .eq('is_read', false);

      if (res1.error) {
        await supabase
          .from('direct_messages')
          .update({ is_read: true })
          .ilike('sender_email', cEmail)
          .ilike('receiver_email', myEmailLower)
          .eq('is_read', false);
      }

      const res2 = await supabase
        .from('wsm_direct_messages')
        .update({ is_read: true, read_at: nowIso })
        .ilike('sender_email', cEmail)
        .ilike('receiver_email', myEmailLower)
        .eq('is_read', false);

      if (res2.error) {
        await supabase
          .from('wsm_direct_messages')
          .update({ is_read: true })
          .ilike('sender_email', cEmail)
          .ilike('receiver_email', myEmailLower)
          .eq('is_read', false);
      }
    } catch (err) {
      console.warn('Error marking messages as read in Supabase:', err);
    }

    window.dispatchEvent(new CustomEvent('wsm_direct_messages_read', {
      detail: { sender_email: cEmail, receiver_email: myEmailLower, read_at: nowIso }
    }));
  }, [myEmailLower]);

  // Soft-delete own message only (shows "Mensagem apagada" for both users)
  const handleDeleteMessage = async (msgId: string) => {
    const targetMsg = messages.find(m => m.id === msgId);
    if (!targetMsg) return;
    if ((targetMsg.sender_email || '').toLowerCase().trim() !== myEmailLower) {
      setActiveMenuMessageId(null);
      return;
    }

    setActiveMenuMessageId(null);
    if (editingMessageId === msgId) {
      setEditingMessageId(null);
      setMessageInput(draftBeforeEditRef.current);
      draftBeforeEditRef.current = '';
    }
    const updatedMessages = messages.map(m =>
      m.id === msgId
        ? {
            ...m,
            content: DELETED_MESSAGE_SENTINEL,
            attachment_url: undefined,
            attachment_name: undefined,
            attachment_type: undefined,
            attachment_size: undefined,
            reactions: {},
            is_edited: false
          }
        : m
    );
    setMessages(updatedMessages);

    const lastMsg = updatedMessages[updatedMessages.length - 1];
    if (lastMsg && lastMsg.id === msgId && activeContact) {
      const cEmail = activeContact.email.toLowerCase().trim();
      setContacts(prev => prev.map(c =>
        c.email.toLowerCase().trim() === cEmail
          ? { ...c, lastMessage: 'Você: Mensagem apagada' }
          : c
      ));
    }

    try {
      const softDeletePayload = {
        content: DELETED_MESSAGE_SENTINEL,
        attachment_url: null,
        attachment_name: null,
        attachment_type: null,
        attachment_size: null,
        reactions: {},
        is_edited: false
      };
      const res1 = await supabase
        .from('direct_messages')
        .update(softDeletePayload)
        .eq('id', msgId)
        .ilike('sender_email', myEmailLower);
      if (res1.error) {
        await supabase
          .from('wsm_direct_messages')
          .update(softDeletePayload)
          .eq('id', msgId)
          .ilike('sender_email', myEmailLower);
      }
    } catch (err) {
      console.warn('Error soft-deleting message:', err);
    }
  };

  // Start editing message in bottom composer
  const handleStartEdit = (msg: ChatMessage) => {
    if (msg.sender_email.toLowerCase().trim() !== myEmailLower || isDeletedMessage(msg)) return;
    setActiveMenuMessageId(null);
    setOpenPop(null);
    if (!editingMessageId) {
      draftBeforeEditRef.current = messageInput;
    }
    setEditingMessageId(msg.id);
    setMessageInput(msg.content);
    requestAnimationFrame(() => {
      const el = composerRef.current;
      if (el) {
        el.focus();
        const len = msg.content.length;
        el.setSelectionRange(len, len);
      }
    });
  };

  // Cancel editing message and restore draft
  const handleCancelEdit = () => {
    setEditingMessageId(null);
    setMessageInput(draftBeforeEditRef.current);
    draftBeforeEditRef.current = '';
    requestAnimationFrame(() => composerRef.current?.focus());
  };

  // Save edited message from bottom composer
  const handleSaveEdit = async (msgId: string) => {
    const trimmed = messageInput.trim();
    if (!trimmed) return;

    const targetMsg = messages.find(m => m.id === msgId);
    if (!targetMsg || targetMsg.sender_email.toLowerCase().trim() !== myEmailLower || isDeletedMessage(targetMsg)) {
      handleCancelEdit();
      return;
    }

    const { censoredText, hasProfanity } = censorProfanity(trimmed);
    if (hasProfanity) {
      setShowProfanityAlert(true);
      if (profanityTimerRef.current) clearTimeout(profanityTimerRef.current);
      profanityTimerRef.current = setTimeout(() => setShowProfanityAlert(false), 4500);
    }

    const updatedMessages = messages.map(m =>
      m.id === msgId ? { ...m, content: censoredText, is_edited: true } : m
    );
    setMessages(updatedMessages);

    const lastMsg = updatedMessages[updatedMessages.length - 1];
    if (lastMsg && lastMsg.id === msgId && activeContact) {
      const cEmail = activeContact.email.toLowerCase().trim();
      setContacts(prev => prev.map(c =>
        c.email.toLowerCase().trim() === cEmail
          ? { ...c, lastMessage: `Você: ${censoredText}` }
          : c
      ));
    }

    setEditingMessageId(null);
    setMessageInput('');
    draftBeforeEditRef.current = '';
    requestAnimationFrame(() => composerRef.current?.focus());

    try {
      const payload = { content: censoredText, is_edited: true };
      const res1 = await supabase
        .from('direct_messages')
        .update(payload)
        .eq('id', msgId)
        .ilike('sender_email', myEmailLower);
      if (res1.error) {
        await supabase
          .from('wsm_direct_messages')
          .update(payload)
          .eq('id', msgId)
          .ilike('sender_email', myEmailLower);
      }
    } catch (err) {
      console.warn('Error saving edited message:', err);
    }
  };

  // Toggle Reaction on message
  const handleToggleReaction = async (msgId: string, emoji: string) => {
    setActiveMenuMessageId(null);

    setMessages(prev => prev.map(m => {
      if (m.id !== msgId) return m;
      const currentReactions: Record<string, string[]> = m.reactions ? { ...m.reactions } : {};
      const usersForEmoji = currentReactions[emoji] ? [...currentReactions[emoji]] : [];

      const userIndex = usersForEmoji.indexOf(myEmailLower);
      if (userIndex >= 0) {
        usersForEmoji.splice(userIndex, 1);
      } else {
        usersForEmoji.push(myEmailLower);
      }

      if (usersForEmoji.length > 0) {
        currentReactions[emoji] = usersForEmoji;
      } else {
        delete currentReactions[emoji];
      }

      const updatedMsg = { ...m, reactions: currentReactions };

      (async () => {
        try {
          const payload = { reactions: currentReactions };
          const res1 = await supabase.from('direct_messages').update(payload).eq('id', msgId);
          if (res1.error) {
            await supabase.from('wsm_direct_messages').update(payload).eq('id', msgId);
          }
        } catch (e) {
          console.warn('Error persisting reaction:', e);
        }
      })();

      return updatedMsg;
    }));
  };

  // Toggle mute notifications for active contact
  const handleToggleMute = () => {
    if (!activeContact) return;
    const targetEmail = activeContact.email.toLowerCase().trim();
    const currentlyMuted = mutedEmails.includes(targetEmail);
    setMutedEmails(prev =>
      currentlyMuted ? prev.filter(e => e !== targetEmail) : [...prev, targetEmail]
    );
    setOpenPop(null);
    showToast(currentlyMuted ? 'Notificações ativadas' : 'Notificações silenciadas');
  };

  // Clear entire conversation with real Undo toast
  const handleClearConversation = () => {
    if (!activeContact) return;
    const targetEmail = activeContact.email.toLowerCase().trim();
    const backup = [...messages];
    const backupLastMsg = activeContact.lastMessage;
    const backupLastTime = activeContact.lastMessageTime;
    const backupLastTs = activeContact.lastMessageTimestamp;
    const idsToDelete = backup.map(m => m.id).filter(Boolean);

    setMessages([]);
    setContacts(prev => prev.map(c =>
      c.email.toLowerCase().trim() === targetEmail
        ? { ...c, lastMessage: '', lastMessageTime: '', lastMessageTimestamp: 0, unreadCount: 0 }
        : c
    ));
    setOpenPop(null);

    if (pendingClearTimerRef.current) clearTimeout(pendingClearTimerRef.current);

    pendingClearTimerRef.current = setTimeout(async () => {
      pendingClearTimerRef.current = null;
      try {
        const storageKey = `athenas_chat_${[myEmailLower, targetEmail].sort().join('_')}`;
        localStorage.removeItem(storageKey);
      } catch {
        // ignore
      }
      if (idsToDelete.length > 0) {
        try {
          await supabase.from('direct_messages').delete().in('id', idsToDelete);
          await supabase.from('wsm_direct_messages').delete().in('id', idsToDelete);
        } catch (err) {
          console.warn('Error clearing messages in Supabase:', err);
        }
      }
    }, 4500);

    showToast('Conversa limpa', 'Desfazer', () => {
      if (pendingClearTimerRef.current) {
        clearTimeout(pendingClearTimerRef.current);
        pendingClearTimerRef.current = null;
      }
      setMessages(backup);
      setContacts(prev => prev.map(c =>
        c.email.toLowerCase().trim() === targetEmail
          ? {
              ...c,
              lastMessage: backupLastMsg,
              lastMessageTime: backupLastTime,
              lastMessageTimestamp: backupLastTs
            }
          : c
      ));
    });
  };

  // Archive / unarchive conversation with Undo toast
  const handleArchiveToggle = (contact: ChatContact, archive: boolean) => {
    const emailLower = contact.email.toLowerCase().trim();
    setSwipedEmail(null);
    setArchivedEmails(prev => {
      if (archive) return prev.includes(emailLower) ? prev : [...prev, emailLower];
      return prev.filter(e => e !== emailLower);
    });
    if (archive && activeContact?.email.toLowerCase().trim() === emailLower) {
      setActiveContact(null);
    }
    showToast(
      archive ? 'Conversa arquivada' : 'Conversa desarquivada',
      'Desfazer',
      () => {
        setArchivedEmails(prev => {
          if (archive) return prev.filter(e => e !== emailLower);
          return prev.includes(emailLower) ? prev : [...prev, emailLower];
        });
      }
    );
  };

  // Delete conversation row from swipe action with Undo toast
  const handleDeleteConversationRow = async (contact: ChatContact) => {
    const emailLower = contact.email.toLowerCase().trim();
    setSwipedEmail(null);
    const isActive = activeContact?.email.toLowerCase().trim() === emailLower;
    if (isActive) {
      handleClearConversation();
      return;
    }

    const storageKey = `athenas_chat_${[myEmailLower, emailLower].sort().join('_')}`;
    let backupLocal: string | null = null;
    try {
      backupLocal = localStorage.getItem(storageKey);
    } catch {
      // ignore
    }
    const backupContact = { ...contact };

    setContacts(prev => prev.map(c =>
      c.email.toLowerCase().trim() === emailLower
        ? { ...c, lastMessage: '', lastMessageTime: '', lastMessageTimestamp: 0, unreadCount: 0 }
        : c
    ));
    setArchivedEmails(prev => prev.filter(e => e !== emailLower));

    if (pendingClearTimerRef.current) clearTimeout(pendingClearTimerRef.current);
    pendingClearTimerRef.current = setTimeout(async () => {
      pendingClearTimerRef.current = null;
      try {
        localStorage.removeItem(storageKey);
      } catch {
        // ignore
      }
      try {
        await supabase
          .from('direct_messages')
          .delete()
          .or(`and(sender_email.ilike.${myEmailLower},receiver_email.ilike.${emailLower}),and(sender_email.ilike.${emailLower},receiver_email.ilike.${myEmailLower})`);
        await supabase
          .from('wsm_direct_messages')
          .delete()
          .or(`and(sender_email.ilike.${myEmailLower},receiver_email.ilike.${emailLower}),and(sender_email.ilike.${emailLower},receiver_email.ilike.${myEmailLower})`);
      } catch (err) {
        console.warn('Error deleting conversation:', err);
      }
    }, 4500);

    showToast('Conversa apagada', 'Desfazer', () => {
      if (pendingClearTimerRef.current) {
        clearTimeout(pendingClearTimerRef.current);
        pendingClearTimerRef.current = null;
      }
      try {
        if (backupLocal !== null) localStorage.setItem(storageKey, backupLocal);
      } catch {
        // ignore
      }
      setContacts(prev => prev.map(c =>
        c.email.toLowerCase().trim() === emailLower ? backupContact : c
      ));
    });
  };

  // Smart scroll to bottom
  const lastActiveContactRef = useRef<string | null>(null);
  const lastMessageCountRef = useRef<number>(0);
  const lastMessageIdRef = useRef<string | null>(null);

  const scrollToBottom = useCallback((force = false) => {
    const container = messagesContainerRef.current;
    if (!container) return;
    const isNearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 180;
    if (force || isNearBottom) {
      requestAnimationFrame(() => {
        container.scrollTop = container.scrollHeight;
      });
    }
  }, []);

  useEffect(() => {
    const activeEmail = activeContact?.email;
    const contactChanged = lastActiveContactRef.current !== activeEmail;
    const currentCount = messages.length;
    const lastMsgId = currentCount > 0 ? messages[currentCount - 1].id : null;
    const isNewMessageAdded = currentCount > lastMessageCountRef.current || (lastMsgId !== null && lastMsgId !== lastMessageIdRef.current);

    if (contactChanged) {
      lastActiveContactRef.current = activeEmail || null;
      lastMessageCountRef.current = currentCount;
      lastMessageIdRef.current = lastMsgId;
      setTimeout(() => scrollToBottom(true), 60);
    } else if (isNewMessageAdded) {
      lastMessageCountRef.current = currentCount;
      lastMessageIdRef.current = lastMsgId;
      scrollToBottom(false);
    }
  }, [messages, activeContact, selectedFile, scrollToBottom]);

  // Load Monitored Conversations for Teacher
  useEffect(() => {
    if (currentUserRole !== 'teacher') return;

    let isMounted = true;
    async function fetchMonitoredChats() {
      if (isMounted && monitoredPairs.length === 0) setLoadingMonitored(true);
      try {
        const { data: profiles } = await supabase
          .from('wsm_user_profiles')
          .select('id, nome_completo, turma, email, anos_lecionados, materia');

        const { data: vClasses } = await supabase
          .from('wsm_virtual_classes')
          .select('id, name, student_emails, teacher_email');

        const myProfile = (profiles || []).find(p => p.email && p.email.toLowerCase().trim() === myEmailLower);
        const profileTaught = parseAnosLecionados(myProfile?.anos_lecionados);
        const propsTaught = parseAnosLecionados(userAnosLecionados);

        const teacherVClasses = (vClasses || []).filter(
          vc => (vc.teacher_email || '').toLowerCase().trim() === myEmailLower
        );
        const vClassNames = teacherVClasses.map(vc => vc.name).filter(Boolean);
        const combinedTaughtClasses = Array.from(new Set([...propsTaught, ...profileTaught, ...vClassNames]));

        const teacherVClassStudents = new Set<string>();
        teacherVClasses.forEach(vc => {
          parseStudentEmails(vc.student_emails).forEach(e => teacherVClassStudents.add(e));
        });

        const taughtStudentsMap = new Map<string, { email: string; name: string; turma: string }>();
        (profiles || []).forEach(p => {
          if (!p.email) return;
          const emailLower = p.email.toLowerCase().trim();
          const pTaughtClean = parseAnosLecionados(p.anos_lecionados);
          const isTeacher = pTaughtClean.length > 0 || Boolean(p.materia) || emailLower.includes('prof');

          if (!isTeacher) {
            const matchesTaughtClass = combinedTaughtClasses.length > 0 && combinedTaughtClasses.some(cls => areTurmasMatching(p.turma, cls));
            const matchesVClass = teacherVClassStudents.has(emailLower);

            if (matchesTaughtClass || matchesVClass) {
              taughtStudentsMap.set(emailLower, {
                email: p.email,
                name: p.nome_completo || p.email.split('@')[0],
                turma: p.turma || 'Turma'
              });
            }
          }
        });

        let dbMessages: ChatMessage[] = [];
        try {
          const res1 = await supabase
            .from('wsm_direct_messages')
            .select('*')
            .order('created_at', { ascending: true });

          if (!res1.error && res1.data) {
            dbMessages = res1.data as ChatMessage[];
          } else {
            const res2 = await supabase
              .from('direct_messages')
              .select('*')
              .order('created_at', { ascending: true });
            if (!res2.error && res2.data) {
              dbMessages = res2.data as ChatMessage[];
            }
          }
        } catch (e) {
          console.warn('Monitored messages fetch fallback:', e);
        }

        const pairMap = new Map<string, MonitoredConversationPair>();

        dbMessages.forEach((msg: ChatMessage) => {
          if (msg.sender_role && msg.sender_role !== 'student') return;
          if (msg.receiver_role && msg.receiver_role !== 'student') return;
          const senderLower = msg.sender_email.toLowerCase().trim();
          const receiverLower = msg.receiver_email.toLowerCase().trim();

          if (taughtStudentsMap.has(senderLower) && taughtStudentsMap.has(receiverLower)) {
            const pairKey = [senderLower, receiverLower].sort().join('_');
            const s1 = taughtStudentsMap.get(senderLower)!;
            const s2 = taughtStudentsMap.get(receiverLower)!;

            if (!pairMap.has(pairKey)) {
              pairMap.set(pairKey, {
                pairKey,
                student1: s1,
                student2: s2,
                turma: s1.turma || s2.turma || 'Turma',
                messages: [],
                lastMessage: '',
                lastMessageTime: ''
              });
            }

            const pairObj = pairMap.get(pairKey)!;
            pairObj.messages.push(msg);
            pairObj.lastMessage = isDeletedMessage(msg)
              ? 'Mensagem apagada'
              : (msg.content || (msg.attachment_name ? `Anexo: ${msg.attachment_name}` : 'Mensagem'));
            pairObj.lastMessageTime = formatClockTime(msg.created_at) || 'Agora';
          }
        });

        const pairsArray = Array.from(pairMap.values());

        if (isMounted) {
          setMonitoredPairs(pairsArray);
          if (pairsArray.length > 0) {
            setActiveMonitoredPairKey(prev => prev || pairsArray[0].pairKey);
          } else {
            setActiveMonitoredPairKey(null);
          }
        }
      } catch (err) {
        console.error('Error loading monitored chats:', err);
      } finally {
        if (isMounted) setLoadingMonitored(false);
      }
    }

    fetchMonitoredChats();
    const interval = setInterval(fetchMonitoredChats, 8000);
    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [currentUserRole, JSON.stringify(userAnosLecionados), myEmailLower]);

  const activeMonitoredPair = useMemo(() => {
    return monitoredPairs.find(p => p.pairKey === activeMonitoredPairKey) || monitoredPairs[0] || null;
  }, [monitoredPairs, activeMonitoredPairKey]);

  const filteredMonitoredPairs = useMemo(() => {
    return monitoredPairs.filter(pair => {
      const s1 = pair.student1.name.toLowerCase();
      const s2 = pair.student2.name.toLowerCase();
      const t = pair.turma.toLowerCase();
      const query = monitoredSearchTerm.toLowerCase();

      const matchesQuery = s1.includes(query) || s2.includes(query) || t.includes(query);
      if (!matchesQuery) return false;

      if (monitoredTurmaFilter !== 'todas') {
        return areTurmasMatching(pair.turma, monitoredTurmaFilter);
      }
      return true;
    });
  }, [monitoredPairs, monitoredSearchTerm, monitoredTurmaFilter]);

  // 1. Fetch valid contacts
  useEffect(() => {
    let isMounted = true;

    async function loadContacts() {
      setLoadingContacts(true);
      try {
        let mappedContacts: ChatContact[] = [];

        if (currentUserRole === 'student') {
          const enrolledTeachers = await getStudentTeachers(myEmailLower, userTurma);
          const allowedTeacherEmails = new Set(
            enrolledTeachers.map(t => (t.email || '').toLowerCase().trim()).filter(Boolean)
          );

          const { data: vClasses } = await supabase
            .from('wsm_virtual_classes')
            .select('id, name, student_emails, teacher_email');

          let myTurma = (userTurma || '').trim();
          const myVClasses = (vClasses || []).filter(vc => {
            const emails = parseStudentEmails(vc.student_emails);
            return emails.includes(myEmailLower);
          });

          if (!myTurma && myVClasses.length > 0) {
            myTurma = myVClasses[0].name || '';
          }
          setResolvedStudentTurma(myTurma);

          const classmateEmailsSet = new Set<string>();
          myVClasses.forEach(vc => {
            parseStudentEmails(vc.student_emails).forEach(e => {
              if (e && e !== myEmailLower && !e.endsWith('@example.com') && !e.endsWith('@atenas.com')) {
                classmateEmailsSet.add(e);
              }
            });
          });

          const classmateEmails = Array.from(classmateEmailsSet);
          let classmateProfiles: any[] = [];

          if (classmateEmails.length > 0) {
            const { data: cData } = await supabase
              .from('wsm_user_profiles')
              .select('id, nome_completo, turma, email, role, last_seen_at, updated_at')
              .in('email', classmateEmails);

            if (cData) classmateProfiles = cData;
          }

          enrolledTeachers.forEach(t => {
            mappedContacts.push({
              email: t.email,
              name: t.nome_completo || t.email.split('@')[0],
              role: 'teacher',
              turma: 'Professor',
              materia: t.materia || 'Biologia',
              isOnline: true
            });
          });

          classmateProfiles.forEach(c => {
            const cEmail = (c.email || '').toLowerCase().trim();
            if (cEmail !== myEmailLower && c.role !== 'teacher') {
              const lastSeen = c.last_seen_at || c.updated_at;
              const diffSec = lastSeen ? Math.floor((Date.now() - new Date(lastSeen).getTime()) / 1000) : 0;
              const isOnline = lastSeen ? diffSec < 180 : true;
              mappedContacts.push({
                email: c.email,
                name: c.nome_completo || c.email.split('@')[0],
                role: 'student',
                turma: c.turma || myTurma || 'Aluno',
                isOnline,
                lastSeenAt: lastSeen
              });
            }
          });

          try {
            const { data: histMsgs } = await supabase
              .from('wsm_direct_messages')
              .select('sender_email, sender_name, sender_role, receiver_email, receiver_name, receiver_role, turma_context')
              .or(`sender_email.ilike.${myEmailLower},receiver_email.ilike.${myEmailLower}`);

            const existingEmails = new Set(mappedContacts.map(c => c.email.toLowerCase().trim()));

            (histMsgs || []).forEach(m => {
              const otherEmail = (m.sender_email.toLowerCase().trim() === myEmailLower ? m.receiver_email : m.sender_email).toLowerCase().trim();
              const otherName = m.sender_email.toLowerCase().trim() === myEmailLower ? m.receiver_name : m.sender_name;
              const otherRole = m.sender_email.toLowerCase().trim() === myEmailLower ? m.receiver_role : m.sender_role;

              if (otherEmail && otherEmail !== myEmailLower && !existingEmails.has(otherEmail)) {
                const isProf = otherRole === 'teacher' || otherEmail.includes('prof');
                if (isProf) {
                  if (allowedTeacherEmails.has(otherEmail)) {
                    existingEmails.add(otherEmail);
                    mappedContacts.push({
                      email: otherEmail,
                      name: otherName || otherEmail.split('@')[0],
                      role: 'teacher',
                      turma: m.turma_context || 'Professor',
                      materia: 'Biologia',
                      isOnline: true
                    });
                  }
                } else if (classmateEmailsSet.has(otherEmail)) {
                  existingEmails.add(otherEmail);
                  mappedContacts.push({
                    email: otherEmail,
                    name: otherName || otherEmail.split('@')[0],
                    role: 'student',
                    turma: m.turma_context || 'Aluno',
                    isOnline: true
                  });
                }
              }
            });
          } catch (e) {
            console.warn('Fallback loading history contacts:', e);
          }
        } else {
          const { data: profiles } = await supabase
            .from('wsm_user_profiles')
            .select('id, nome_completo, turma, anos_lecionados, materia, email, role, last_seen_at, updated_at');

          const rawList: any[] = profiles || [];

          const { data: vClasses } = await supabase
            .from('wsm_virtual_classes')
            .select('id, name, student_emails, teacher_email');

          const myProfile = rawList.find(
            p => p.email && p.email.toLowerCase().trim() === myEmailLower
          );

          let filteredProfiles = rawList.filter(
            p => p.email && p.email.toLowerCase().trim() !== myEmailLower
          );

          const profileTaught = parseAnosLecionados(myProfile?.anos_lecionados);
          const propsTaught = parseAnosLecionados(userAnosLecionados);

          const myCreatedVClasses = (vClasses || []).filter(
            vc => (vc.teacher_email || '').toLowerCase().trim() === myEmailLower
          );
          const vClassNames = myCreatedVClasses.map(vc => vc.name).filter(Boolean);
          const combinedTaughtClasses = Array.from(new Set([...propsTaught, ...profileTaught, ...vClassNames]));
          setResolvedTaughtClasses(combinedTaughtClasses);

          const myVClassStudents = new Set<string>();
          myCreatedVClasses.forEach(vc => {
            parseStudentEmails(vc.student_emails).forEach(e => myVClassStudents.add(e));
          });

          filteredProfiles = filteredProfiles.filter(p => {
            const pEmail = (p.email || '').toLowerCase().trim();
            if (pEmail.endsWith('@example.com') || pEmail.endsWith('@atenas.com')) return false;
            if (myVClassStudents.has(pEmail)) return true;

            const pTaughtClean = parseAnosLecionados(p.anos_lecionados);
            const isTeacher = p.role === 'teacher' || pTaughtClean.length > 0 || Boolean(p.materia) || pEmail.includes('prof');

            if (isTeacher) {
              const sharesTaughtClass = pTaughtClean.some(t => combinedTaughtClasses.some(ct => areTurmasMatching(t, ct)));
              const sharesVirtualClass = myCreatedVClasses.some(vc => (vc.teacher_email || '').toLowerCase().trim() === pEmail);
              return sharesTaughtClass || sharesVirtualClass;
            }
            return p.turma && combinedTaughtClasses.some(ct => areTurmasMatching(p.turma, ct));
          });

          mappedContacts = filteredProfiles.map(p => {
            const pTaughtClean = parseAnosLecionados(p.anos_lecionados);
            const isTeacher = p.role === 'teacher' || pTaughtClean.length > 0 || Boolean(p.materia) || (p.email && p.email.toLowerCase().includes('prof'));
            const lastSeen = p.last_seen_at || p.updated_at;
            const diffSec = lastSeen ? Math.floor((Date.now() - new Date(lastSeen).getTime()) / 1000) : 0;
            const isOnline = lastSeen ? diffSec < 180 : true;

            return {
              email: p.email,
              name: p.nome_completo || p.email.split('@')[0],
              role: isTeacher ? 'teacher' : 'student',
              turma: isTeacher ? (pTaughtClean.join(', ') || 'Professor') : (p.turma || userTurma || 'Turma'),
              materia: p.materia || (isTeacher ? 'Biologia' : undefined),
              isOnline,
              lastSeenAt: lastSeen
            };
          });

          const existingEmails = new Set(mappedContacts.map(c => c.email.toLowerCase().trim()));

          myCreatedVClasses.forEach(vc => {
            parseStudentEmails(vc.student_emails).forEach(sEmail => {
              if (sEmail && sEmail !== myEmailLower && !existingEmails.has(sEmail)) {
                existingEmails.add(sEmail);
                const sProf = rawList.find(p => p.email && p.email.toLowerCase().trim() === sEmail);
                mappedContacts.push({
                  email: sEmail,
                  name: sProf?.nome_completo || sEmail.split('@')[0],
                  role: 'student',
                  turma: sProf?.turma || vc.name || 'Aluno',
                  isOnline: true
                });
              }
            });
          });

          try {
            const { data: histMsgs } = await supabase
              .from('wsm_direct_messages')
              .select('sender_email, sender_name, sender_role, receiver_email, receiver_name, receiver_role, turma_context')
              .or(`sender_email.ilike.${myEmailLower},receiver_email.ilike.${myEmailLower}`);

            (histMsgs || []).forEach(m => {
              const otherEmail = (m.sender_email.toLowerCase().trim() === myEmailLower ? m.receiver_email : m.sender_email).toLowerCase().trim();
              const otherName = m.sender_email.toLowerCase().trim() === myEmailLower ? m.receiver_name : m.sender_name;
              const otherRole = m.sender_email.toLowerCase().trim() === myEmailLower ? m.receiver_role : m.sender_role;

              if (otherEmail && otherEmail !== myEmailLower && !existingEmails.has(otherEmail)) {
                existingEmails.add(otherEmail);
                mappedContacts.push({
                  email: otherEmail,
                  name: otherName || otherEmail.split('@')[0],
                  role: (otherRole as any) || (otherEmail.includes('prof') ? 'teacher' : 'student'),
                  turma: m.turma_context || 'Sala Virtual',
                  materia: (otherRole === 'teacher' || otherEmail.includes('prof')) ? 'Biologia' : undefined,
                  isOnline: true
                });
              }
            });
          } catch (e) {
            console.warn('Fallback loading history contacts:', e);
          }
        }

        if (isMounted) {
          setContacts(mappedContacts);
          if (mappedContacts.length > 0) {
            setActiveContact(prev => prev || mappedContacts[0]);
          } else {
            setActiveContact(null);
          }
        }
      } catch (err) {
        console.error('Error loading chat contacts:', err);
      } finally {
        if (isMounted) setLoadingContacts(false);
      }
    }

    loadContacts();
    return () => { isMounted = false; };
  }, [myEmailLower, currentUserRole, userTurma, JSON.stringify(userAnosLecionados)]);

  // 2. Fetch and Subscribe Messages for active contact
  const activeContactEmail = activeContact?.email;

  useEffect(() => {
    if (!activeContact || !activeContactEmail) return;

    let isMounted = true;
    const contactEmailLower = activeContactEmail.toLowerCase().trim();

    async function loadConversationMessages(isBackground = false) {
      if (!isBackground && isMounted) setLoadingMessages(true);
      try {
        let data: any[] | null = null;
        let fetchErr: any = null;

        try {
          const res1 = await supabase
            .from('direct_messages')
            .select('*')
            .or(`and(sender_email.ilike.${myEmailLower},receiver_email.ilike.${contactEmailLower}),and(sender_email.ilike.${contactEmailLower},receiver_email.ilike.${myEmailLower})`)
            .order('created_at', { ascending: true });

          if (!res1.error && res1.data && res1.data.length > 0) {
            data = res1.data;
          } else {
            const res2 = await supabase
              .from('wsm_direct_messages')
              .select('*')
              .or(`and(sender_email.ilike.${myEmailLower},receiver_email.ilike.${contactEmailLower}),and(sender_email.ilike.${contactEmailLower},receiver_email.ilike.${myEmailLower})`)
              .order('created_at', { ascending: true });

            if (!res2.error && res2.data && res2.data.length > 0) {
              data = res2.data;
            } else if (!res1.error && res1.data) {
              data = res1.data;
            } else {
              fetchErr = res1.error || res2.error;
            }
          }
        } catch (err) {
          fetchErr = err;
        }

        if (!fetchErr && data && data.length > 0 && isMounted) {
          const normalized = data.map(m => {
            if ((m.sender_email || '').toLowerCase().trim() === contactEmailLower &&
                (m.receiver_email || '').toLowerCase().trim() === myEmailLower) {
              return { ...m, is_read: true };
            }
            return m;
          });
          setMessages(normalized);
          markConversationAsRead(contactEmailLower);
        } else {
          const storageKey = `athenas_chat_${[myEmailLower, contactEmailLower].sort().join('_')}`;
          const localSaved = localStorage.getItem(storageKey);
          if (localSaved && isMounted) {
            const parsed = JSON.parse(localSaved);
            if (Array.isArray(parsed) && parsed.length > 0) {
              setMessages(parsed);
              markConversationAsRead(contactEmailLower);
            } else {
              setMessages([]);
            }
          } else if (isMounted) {
            setMessages([]);
          }
        }
      } catch (err) {
        console.warn('Direct messages query fallback:', err);
      } finally {
        if (!isBackground && isMounted) setLoadingMessages(false);
      }
    }

    loadConversationMessages(false);

    const channel = supabase
      .channel(`chat_${[myEmailLower, contactEmailLower].sort().join('_')}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'wsm_direct_messages' },
        (payload) => {
          const newMsg = payload.new as ChatMessage;
          if (
            newMsg && newMsg.sender_email && newMsg.receiver_email &&
            ((newMsg.sender_email.toLowerCase() === myEmailLower && newMsg.receiver_email.toLowerCase() === contactEmailLower) ||
            (newMsg.sender_email.toLowerCase() === contactEmailLower && newMsg.receiver_email.toLowerCase() === myEmailLower))
          ) {
            const isFromContact = newMsg.sender_email.toLowerCase() === contactEmailLower;
            const updatedMsg = isFromContact ? { ...newMsg, is_read: true } : newMsg;

            setMessages(prev => prev.some(m => m.id === newMsg.id) ? prev : [...prev, updatedMsg]);
            if (isFromContact) markConversationAsRead(contactEmailLower);
          }
        }
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'direct_messages' },
        (payload) => {
          const newMsg = payload.new as ChatMessage;
          if (
            newMsg && newMsg.sender_email && newMsg.receiver_email &&
            ((newMsg.sender_email.toLowerCase() === myEmailLower && newMsg.receiver_email.toLowerCase() === contactEmailLower) ||
            (newMsg.sender_email.toLowerCase() === contactEmailLower && newMsg.receiver_email.toLowerCase() === myEmailLower))
          ) {
            const isFromContact = newMsg.sender_email.toLowerCase() === contactEmailLower;
            const updatedMsg = isFromContact ? { ...newMsg, is_read: true } : newMsg;

            setMessages(prev => prev.some(m => m.id === newMsg.id) ? prev : [...prev, updatedMsg]);
            if (isFromContact) markConversationAsRead(contactEmailLower);
          }
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'wsm_direct_messages' },
        (payload) => {
          const updatedMsg = payload.new as ChatMessage;
          if (!updatedMsg?.id) return;
          if (updatedMsg.is_read) {
            const readClock = formatClockTime(updatedMsg.read_at || new Date().toISOString());
            setReadAtMap(prev => (prev[updatedMsg.id] ? prev : { ...prev, [updatedMsg.id]: readClock }));
          }
          setMessages(prev => prev.map(m => (m.id === updatedMsg.id ? { ...m, ...updatedMsg } : m)));
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'direct_messages' },
        (payload) => {
          const updatedMsg = payload.new as ChatMessage;
          if (!updatedMsg?.id) return;
          if (updatedMsg.is_read) {
            const readClock = formatClockTime(updatedMsg.read_at || new Date().toISOString());
            setReadAtMap(prev => (prev[updatedMsg.id] ? prev : { ...prev, [updatedMsg.id]: readClock }));
          }
          setMessages(prev => prev.map(m => (m.id === updatedMsg.id ? { ...m, ...updatedMsg } : m)));
        }
      )
      .subscribe();

    return () => {
      isMounted = false;
      supabase.removeChannel(channel);
    };
  }, [activeContactEmail, myEmailLower, currentUserName, markConversationAsRead]);

  // Persist local state whenever messages update
  useEffect(() => {
    if (!activeContact || messages.length === 0) return;
    const contactEmailLower = activeContact.email.toLowerCase().trim();
    const storageKey = `athenas_chat_${[myEmailLower, contactEmailLower].sort().join('_')}`;
    try {
      localStorage.setItem(storageKey, JSON.stringify(messages));
    } catch {
      // Storage quota fallback
    }
  }, [messages, activeContact, myEmailLower]);

  // Keep activeContactEmailRef updated
  useEffect(() => {
    activeContactEmailRef.current = activeContact?.email || null;
    if (activeContact?.email) {
      markConversationAsRead(activeContact.email);
    }
  }, [activeContact?.email, markConversationAsRead]);

  // Periodically update unread counts, previews and timestamps for sidebar sorting
  useEffect(() => {
    if (contacts.length === 0 || !myEmailLower) return;

    let isMounted = true;

    async function refreshContactsSummary() {
      try {
        let dbMsgs: ChatMessage[] = [];
        const res1 = await supabase
          .from('direct_messages')
          .select('*')
          .or(`sender_email.ilike.${myEmailLower},receiver_email.ilike.${myEmailLower}`)
          .order('created_at', { ascending: true });

        if (!res1.error && res1.data) {
          dbMsgs = res1.data as ChatMessage[];
        } else {
          const res2 = await supabase
            .from('wsm_direct_messages')
            .select('*')
            .or(`sender_email.ilike.${myEmailLower},receiver_email.ilike.${myEmailLower}`)
            .order('created_at', { ascending: true });
          if (!res2.error && res2.data) {
            dbMsgs = res2.data as ChatMessage[];
          }
        }

        if (!isMounted) return;

        setContacts(prevContacts => {
          let hasChanges = false;
          const currentActiveEmail = (activeContactEmailRef.current || '').toLowerCase().trim();

          const updated = prevContacts.map(contact => {
            const cEmail = (contact.email || '').toLowerCase().trim();
            const convMsgs = dbMsgs.filter(m => {
              const s = (m.sender_email || '').toLowerCase().trim();
              const r = (m.receiver_email || '').toLowerCase().trim();
              return (s === cEmail && r === myEmailLower) || (s === myEmailLower && r === cEmail);
            });

            const isCurrentActive = Boolean(currentActiveEmail && currentActiveEmail === cEmail);
            const unreadMsgs = convMsgs.filter(m => {
              const s = (m.sender_email || '').toLowerCase().trim();
              const r = (m.receiver_email || '').toLowerCase().trim();
              return s === cEmail && r === myEmailLower && m.is_read !== true;
            });

            const unreadCount = isCurrentActive ? 0 : unreadMsgs.length;

            if (isCurrentActive && unreadMsgs.length > 0) {
              markConversationAsRead(cEmail);
            }

            const lastMsg = convMsgs[convMsgs.length - 1];
            let lastMessageStr = contact.lastMessage || '';
            let lastMessageTimeStr = contact.lastMessageTime || '';
            let lastMessageTs = contact.lastMessageTimestamp || 0;

            if (lastMsg) {
              const isFromMe = (lastMsg.sender_email || '').toLowerCase().trim() === myEmailLower;
              const rawPreview = isDeletedMessage(lastMsg)
                ? 'Mensagem apagada'
                : isMessageAttachmentImage(lastMsg)
                  ? 'Foto'
                  : lastMsg.attachment_name
                    ? lastMsg.attachment_name
                    : censorProfanity(lastMsg.content || '').censoredText || 'Mensagem';
              lastMessageStr = isFromMe ? `Você: ${rawPreview}` : rawPreview;
              lastMessageTimeStr = formatClockTime(lastMsg.created_at);
              const d = new Date(lastMsg.created_at);
              lastMessageTs = isNaN(d.getTime()) ? 0 : d.getTime();
            }

            if (
              contact.unreadCount !== unreadCount ||
              contact.lastMessage !== lastMessageStr ||
              contact.lastMessageTime !== lastMessageTimeStr ||
              contact.lastMessageTimestamp !== lastMessageTs
            ) {
              hasChanges = true;
              return {
                ...contact,
                unreadCount,
                lastMessage: lastMessageStr,
                lastMessageTime: lastMessageTimeStr,
                lastMessageTimestamp: lastMessageTs
              };
            }
            return contact;
          });

          return hasChanges ? updated : prevContacts;
        });
      } catch (err) {
        console.warn('Error refreshing contacts summary:', err);
      }
    }

    refreshContactsSummary();
    const interval = setInterval(refreshContactsSummary, 30000);

    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [contacts.length, myEmailLower, markConversationAsRead]);

  // File selection handler
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const sizeFormatted = formatFileSize(file.size);
    let fileTypeCategory: 'image' | 'pdf' | 'docx' | 'pptx' | 'xlsx' | 'archive' | 'file' = 'file';

    if (file.type.startsWith('image/')) {
      fileTypeCategory = 'image';
    } else if (file.type === 'application/pdf' || file.name.endsWith('.pdf')) {
      fileTypeCategory = 'pdf';
    } else if (file.name.endsWith('.doc') || file.name.endsWith('.docx')) {
      fileTypeCategory = 'docx';
    } else if (file.name.endsWith('.ppt') || file.name.endsWith('.pptx')) {
      fileTypeCategory = 'pptx';
    } else if (file.name.endsWith('.xls') || file.name.endsWith('.xlsx')) {
      fileTypeCategory = 'xlsx';
    } else if (file.name.endsWith('.zip') || file.name.endsWith('.rar')) {
      fileTypeCategory = 'archive';
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const dataUrl = event.target?.result as string;
      setSelectedFile({
        file,
        previewUrl: dataUrl,
        type: fileTypeCategory,
        sizeFormatted
      });
    };
    reader.readAsDataURL(file);
  };

  // Send Message Handler
  const handleSendMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeContact) return;
    if (editingMessageId) {
      await handleSaveEdit(editingMessageId);
      return;
    }
    if (!messageInput.trim() && !selectedFile) return;

    const textContent = messageInput.trim();
    const contactEmailLower = activeContact.email.toLowerCase().trim();

    const { censoredText, hasProfanity } = censorProfanity(textContent);
    if (hasProfanity) {
      setShowProfanityAlert(true);
      if (profanityTimerRef.current) clearTimeout(profanityTimerRef.current);
      profanityTimerRef.current = setTimeout(() => setShowProfanityAlert(false), 4500);
    }

    const nowIso = new Date().toISOString();
    const newMsg: ChatMessage = {
      id: `msg-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
      sender_email: myEmailLower,
      sender_name: currentUserName,
      sender_role: currentUserRole,
      receiver_email: contactEmailLower,
      receiver_name: activeContact.name,
      content: censoredText,
      attachment_url: selectedFile?.previewUrl || undefined,
      attachment_name: selectedFile?.file.name || undefined,
      attachment_type: selectedFile?.type || undefined,
      attachment_size: selectedFile?.sizeFormatted || undefined,
      turma_context: activeContact.turma,
      is_read: false,
      created_at: nowIso
    };

    const rawPreview = selectedFile
      ? (selectedFile.type === 'image' ? 'Foto' : selectedFile.file.name)
      : censoredText;

    // Mark message ID for iMessage send pop animation
    animatedMessageIdsRef.current.add(newMsg.id);

    // Optimistic UI update + bubble conversation to top
    setMessages(prev => [...prev, newMsg]);
    setContacts(prev => prev.map(c =>
      c.email.toLowerCase().trim() === contactEmailLower
        ? {
            ...c,
            lastMessage: `Você: ${rawPreview}`,
            lastMessageTime: formatClockTime(nowIso),
            lastMessageTimestamp: Date.now()
          }
        : c
    ));
    setMessageInput('');
    setSelectedFile(null);
    setOpenPop(null);
    requestAnimationFrame(() => {
      const container = messagesContainerRef.current;
      if (container) {
        container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
      }
    });
    composerRef.current?.focus();

    try {
      const payload = {
        id: newMsg.id,
        sender_email: newMsg.sender_email,
        sender_name: newMsg.sender_name,
        sender_role: newMsg.sender_role,
        receiver_email: newMsg.receiver_email,
        receiver_name: newMsg.receiver_name,
        content: newMsg.content,
        attachment_url: newMsg.attachment_url,
        attachment_name: newMsg.attachment_name,
        attachment_type: newMsg.attachment_type,
        attachment_size: newMsg.attachment_size,
        turma_context: newMsg.turma_context,
        is_read: false,
        created_at: newMsg.created_at,
        reactions: {},
        is_edited: false
      };
      const res1 = await supabase.from('direct_messages').insert(payload);
      if (res1.error) {
        await supabase.from('wsm_direct_messages').insert(payload);
      }
    } catch (err) {
      console.warn('Supabase message insert fallback to local:', err);
    }
  };

  // Filtered & sorted contacts split between main list and Arquivadas folder
  const { activeFilteredContacts, archivedContactsList, archivedUnreadCount } = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const archivedSet = new Set(archivedEmails.map(e => e.toLowerCase().trim()));
    const matchesSearch = (c: ChatContact) => {
      if (!q) return true;
      const hay = `${c.name} ${c.lastMessage || ''} ${getRoleChipLabel(c)} ${c.turma || ''} ${c.materia || ''}`.toLowerCase();
      return hay.includes(q);
    };

    const active = contacts
      .filter(c => {
        const emailLower = c.email.toLowerCase().trim();
        if (archivedSet.has(emailLower)) return false;
        if (contactFilter === 'alunos' && c.role !== 'student') return false;
        if (contactFilter === 'professores' && c.role !== 'teacher') return false;
        return matchesSearch(c);
      })
      .sort((a, b) => (b.lastMessageTimestamp || 0) - (a.lastMessageTimestamp || 0));

    const archived = contacts
      .filter(c => archivedSet.has(c.email.toLowerCase().trim()) && matchesSearch(c))
      .sort((a, b) => (b.lastMessageTimestamp || 0) - (a.lastMessageTimestamp || 0));

    const archivedUnread = contacts
      .filter(c => archivedSet.has(c.email.toLowerCase().trim()))
      .reduce((sum, c) => sum + (c.unreadCount || 0), 0);

    return {
      activeFilteredContacts: active,
      archivedContactsList: archived,
      archivedUnreadCount: archivedUnread
    };
  }, [contacts, archivedEmails, searchTerm, contactFilter]);

  const filteredContacts = showArchivedFolder ? archivedContactsList : activeFilteredContacts;

  const sheetContacts = useMemo(() => {
    const q = sheetSearch.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter(c =>
      `${c.name} ${getRoleChipLabel(c)} ${c.turma || ''}`.toLowerCase().includes(q)
    );
  }, [contacts, sheetSearch]);

  const totalUnreadCount = useMemo(() => {
    const archivedSet = new Set(archivedEmails.map(e => e.toLowerCase().trim()));
    return contacts
      .filter(c => !archivedSet.has(c.email.toLowerCase().trim()))
      .reduce((sum, c) => sum + (c.unreadCount || 0), 0);
  }, [contacts, archivedEmails]);

  const filterIndex = contactFilter === 'todos' ? 0 : contactFilter === 'alunos' ? 1 : 2;

  // In-chat search matches
  const inChatSearchMatches = useMemo(() => {
    const q = inChatSearchQuery.trim().toLowerCase();
    if (!q) return [] as string[];
    return messages
      .filter(m => !isDeletedMessage(m) && (m.content || '').toLowerCase().includes(q))
      .map(m => m.id);
  }, [messages, inChatSearchQuery]);

  useEffect(() => {
    setInChatSearchMatchIdx(0);
  }, [inChatSearchQuery]);

  useEffect(() => {
    if (!inChatSearchOpen || inChatSearchMatches.length === 0) return;
    const id = inChatSearchMatches[Math.min(inChatSearchMatchIdx, inChatSearchMatches.length - 1)];
    const el = messageNodeRefs.current[id];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [inChatSearchMatchIdx, inChatSearchMatches, inChatSearchOpen]);

  const { lastMyMessageIndex, lastReadMyMessageIndex } = useMemo(() => {
    let lastSent = -1;
    let lastRead = -1;
    for (let idx = messages.length - 1; idx >= 0; idx--) {
      const m = messages[idx];
      if ((m.sender_email || '').toLowerCase().trim() === myEmailLower && !isDeletedMessage(m)) {
        if (lastSent === -1) lastSent = idx;
        if (lastRead === -1 && m.is_read) lastRead = idx;
        if (lastSent !== -1 && lastRead !== -1) break;
      }
    }
    return { lastMyMessageIndex: lastSent, lastReadMyMessageIndex: lastRead };
  }, [messages, myEmailLower]);

  const openChatWith = useCallback((contact: ChatContact) => {
    setActiveContact(contact);
    setActiveMenuMessageId(null);
    setEditingMessageId(null);
    draftBeforeEditRef.current = '';
    setOpenPop(null);
    setSwipedEmail(null);
    setInChatSearchOpen(false);
    setInChatSearchQuery('');
    setMobileShowSidebar(false);
    markConversationAsRead(contact.email);
  }, [markConversationAsRead]);

  // Trigger file picker from attach popover
  const triggerAttachPicker = (mode: 'photo' | 'file') => {
    fileModeRef.current = mode;
    setOpenPop(null);
    if (fileInputRef.current) {
      fileInputRef.current.accept = mode === 'photo'
        ? 'image/*,video/*'
        : '.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.zip,.rar';
      fileInputRef.current.click();
    }
  };

  // ==================== MONITORING MODE (TEACHER) ====================
  if (isMonitoringMode) {
    return (
      <div className="relative flex-1 h-full min-h-0 w-full bg-black text-[#f2f5f4] grid grid-cols-1 md:grid-cols-[320px_1fr] overflow-hidden font-sans">
        {/* Sidebar: Monitored Pairs */}
        <aside className={`${mobileShowSidebar ? 'flex' : 'hidden'} md:flex flex-col min-h-0 min-w-0 bg-[#0b0d0c] border-r border-white/[0.08] h-full`}>
          <div className={`px-4 pt-4 pb-2.5 shrink-0 ${sidebarCollapsed ? 'md:pl-[52px]' : ''}`}>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsMonitoringMode(false)}
                className="w-8 h-8 rounded-full bg-[#1b1d1c] hover:bg-[#242726] text-[#f2f5f4] grid place-items-center transition-colors cursor-pointer shrink-0"
                title="Voltar para Minhas Conversas"
                aria-label="Voltar para Minhas Conversas"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4">
                  <path d="m14.5 5.5-6.5 6.5 6.5 6.5" />
                </svg>
              </button>
              <h1 className="text-[18px] font-bold tracking-[-0.02em] truncate">Supervisão</h1>
              <span className="min-w-[20px] h-5 px-1.5 rounded-full inline-flex items-center justify-center text-[11.5px] font-semibold text-[#f2f5f4]/58 bg-[#1b1d1c] tabular-nums ml-auto">
                {filteredMonitoredPairs.length}
              </span>
            </div>
            <p className="text-[11.5px] text-[#f2f5f4]/40 mt-2 leading-snug">
              Conversas entre alunos das suas turmas: {(resolvedTaughtClasses.length > 0 ? resolvedTaughtClasses : parseAnosLecionados(userAnosLecionados)).join(', ') || 'nenhuma'}
            </p>
          </div>

          <label className="mx-4 mt-1 flex items-center gap-2 h-9 px-[13px] rounded-full bg-[#1b1d1c] focus-within:shadow-[0_0_0_1.5px_rgba(46,230,200,0.55)] transition-shadow shrink-0">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" className="w-[15px] h-[15px] text-[#f2f5f4]/36 shrink-0">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.8-3.8" />
            </svg>
            <input
              type="text"
              placeholder="Buscar aluno ou turma..."
              value={monitoredSearchTerm}
              onChange={(e) => setMonitoredSearchTerm(e.target.value)}
              className="flex-1 min-w-0 bg-transparent border-0 outline-0 text-[13.5px] text-[#f2f5f4] placeholder:text-[#f2f5f4]/36"
            />
          </label>

          <div className="flex items-center gap-1.5 px-4 pt-2.5 pb-1 overflow-x-auto ac-scroll shrink-0">
            <button
              type="button"
              onClick={() => setMonitoredTurmaFilter('todas')}
              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                monitoredTurmaFilter === 'todas'
                  ? 'bg-[#242726] text-[#2ee6c8]'
                  : 'bg-[#1b1d1c] text-[#f2f5f4]/58 hover:text-[#f2f5f4]'
              }`}
            >
              Todas
            </button>
            {parseAnosLecionados(userAnosLecionados).map(t => (
              <button
                key={t}
                type="button"
                onClick={() => setMonitoredTurmaFilter(t)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  cleanTurma(monitoredTurmaFilter) === cleanTurma(t)
                    ? 'bg-[#242726] text-[#2ee6c8]'
                    : 'bg-[#1b1d1c] text-[#f2f5f4]/58 hover:text-[#f2f5f4]'
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto px-2 py-1.5 pb-3 ac-scroll">
            {loadingMonitored ? (
              <div className="py-10 px-6 text-center text-[13px] text-[#f2f5f4]/50 space-y-2">
                <div className="w-6 h-6 border-2 border-[#2ee6c8] border-t-transparent rounded-full animate-spin mx-auto" />
                <p>Carregando conversas...</p>
              </div>
            ) : filteredMonitoredPairs.length === 0 ? (
              <div className="py-10 px-6 text-center text-[#f2f5f4]/58">
                <div className="w-12 h-12 mx-auto mb-3 rounded-full grid place-items-center text-[#2ee6c8] bg-[#1b1d1c]">
                  <Users className="w-[21px] h-[21px]" />
                </div>
                <h3 className="text-[14.5px] font-semibold text-[#f2f5f4] mb-1">Nenhuma conversa</h3>
                <p className="text-[13px] leading-relaxed text-[#f2f5f4]/36">
                  As conversas entre alunos das suas turmas aparecerão aqui automaticamente.
                </p>
              </div>
            ) : (
              filteredMonitoredPairs.map((pair, idx) => {
                const isSelected = activeMonitoredPairKey === pair.pairKey;
                return (
                  <button
                    key={pair.pairKey}
                    type="button"
                    onClick={() => {
                      setActiveMonitoredPairKey(pair.pairKey);
                      setMobileShowSidebar(false);
                    }}
                    className={`w-full flex gap-[11px] items-center text-left px-2.5 py-[9px] rounded-[14px] transition-colors cursor-pointer ${
                      isSelected ? 'bg-[rgba(46,230,200,0.09)]' : 'hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className="flex items-center -space-x-2 shrink-0">
                      <span className="w-8 h-8 rounded-full grid place-items-center text-[11px] font-bold bg-[#2ee6c8] text-[#03231b]">
                        {getInitials(pair.student1.name)}
                      </span>
                      <span className={`w-8 h-8 rounded-full grid place-items-center text-[11px] font-bold border-2 border-[#0b0d0c] ${idx % 2 === 0 ? 'bg-[#3ec6e0] text-[#04222b]' : 'bg-[#26292a] text-[#f2f5f4]'}`}>
                        {getInitials(pair.student2.name)}
                      </span>
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-baseline gap-2">
                        <span className="text-[14px] font-semibold truncate text-[#f2f5f4]">
                          {pair.student1.name.split(' ')[0]} · {pair.student2.name.split(' ')[0]}
                        </span>
                        <span className={`ml-auto text-[11px] tabular-nums shrink-0 ${isSelected ? 'text-[#2ee6c8]' : 'text-[#f2f5f4]/36'}`}>
                          {pair.lastMessageTime}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[13px] text-[#f2f5f4]/58 truncate">{pair.lastMessage}</p>
                      <span className="inline-flex items-center mt-1 px-[7px] py-[1.5px] rounded-full text-[10.5px] font-semibold text-[#2ee6c8] bg-[rgba(46,230,200,0.1)]">
                        {pair.turma} · {pair.messages.length} msgs
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Monitored Chat View */}
        <section className={`${!mobileShowSidebar ? 'flex' : 'hidden'} md:flex relative flex-col min-h-0 min-w-0 bg-black h-full ac-animate-slide md:animate-none`}>
          {activeMonitoredPair ? (
            <>
              <header
                className="absolute top-0 left-0 right-0 z-20 px-4 pt-3 pb-5 flex items-center gap-2.5 pointer-events-none"
                style={{ background: 'linear-gradient(to bottom, rgba(0,0,0,0.9), rgba(0,0,0,0))' }}
              >
                <button
                  type="button"
                  onClick={() => setMobileShowSidebar(true)}
                  className="md:hidden pointer-events-auto w-[38px] h-[38px] rounded-full ac-glass grid place-items-center text-[#f2f5f4] shrink-0 cursor-pointer"
                  aria-label="Voltar"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5">
                    <path d="m14.5 5.5-6.5 6.5 6.5 6.5" />
                  </svg>
                </button>
                <div className="pointer-events-auto flex items-center gap-2.5 min-w-0 px-3.5 py-1.5 rounded-full ac-glass">
                  <div className="flex items-center -space-x-2 shrink-0">
                    <span className="w-7 h-7 rounded-full grid place-items-center text-[10px] font-bold bg-[#2ee6c8] text-[#03231b]">
                      {getInitials(activeMonitoredPair.student1.name)}
                    </span>
                    <span className="w-7 h-7 rounded-full grid place-items-center text-[10px] font-bold bg-[#3ec6e0] text-[#04222b] border-2 border-[#1b1d1c]">
                      {getInitials(activeMonitoredPair.student2.name)}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[14px] font-semibold truncate text-[#f2f5f4]">
                      {activeMonitoredPair.student1.name} & {activeMonitoredPair.student2.name}
                    </div>
                    <div className="text-[11px] text-[#2ee6c8] truncate">
                      Turma {activeMonitoredPair.turma} · Somente leitura
                    </div>
                  </div>
                </div>
                <span className="hidden sm:inline-flex pointer-events-auto ml-auto items-center gap-1.5 px-3 py-1.5 rounded-full ac-glass text-[11.5px] font-medium text-[#f2f5f4]/70">
                  <Lock className="w-3.5 h-3.5 text-[#2ee6c8]" />
                  <span>Sigilo pedagógico</span>
                </span>
              </header>

              <div className="relative z-0 flex-1 overflow-y-auto overflow-x-hidden min-h-0 min-w-0 flex flex-col px-4 md:px-[26px] pt-[86px] pb-[96px] bg-black ac-scroll">
                {activeMonitoredPair.messages.map((msg, i) => {
                  const isS1 = msg.sender_email.toLowerCase().trim() === activeMonitoredPair.student1.email.toLowerCase().trim();
                  const prev = activeMonitoredPair.messages[i - 1];
                  const next = activeMonitoredPair.messages[i + 1];
                  const showDay = shouldShowDateSeparator(prev, msg);
                  const sep = showDay ? formatDateSeparator(msg.created_at) : null;
                  const groupStart = showDay || prev.sender_email.toLowerCase().trim() !== msg.sender_email.toLowerCase().trim();
                  const groupEnd = !next || shouldShowDateSeparator(msg, next) || next.sender_email.toLowerCase().trim() !== msg.sender_email.toLowerCase().trim();
                  const deleted = isDeletedMessage(msg);

                  return (
                    <React.Fragment key={msg.id}>
                      {showDay && sep && (
                        <p className="text-center text-[12px] text-[#6E6E76] mt-[14px] mb-[8px] shrink-0 select-none">
                          <b className="font-semibold text-[#9A9AA2]">{sep.boldPart}</b> {sep.timePart}
                        </p>
                      )}
                      <div className={`flex isolate min-w-0 w-full ${isS1 ? 'justify-start' : 'justify-end'} ${groupStart ? 'mt-3' : 'mt-0.5'}`}>
                        {isS1 && (
                          groupEnd
                            ? <span className="relative z-10 w-[26px] h-[26px] rounded-full grid place-items-center text-[9.5px] font-bold bg-[#3ec6e0] text-[#04222b] self-end mr-[7px] shrink-0">{getInitials(msg.sender_name)}</span>
                            : <span className="w-[26px] mr-[7px] shrink-0" />
                        )}
                        <div className={`min-w-0 max-w-[78%] md:max-w-[min(65%,520px)] flex flex-col ${isS1 ? 'items-start' : 'items-end'}`}>
                          {groupStart && (
                            <div className="text-[11px] text-[#f2f5f4]/36 mb-[3px] px-3">{msg.sender_name}</div>
                          )}
                          <div className={`relative min-w-0 max-w-full px-[13px] pt-2 pb-[7px] rounded-[18px] text-[14.5px] leading-[1.4] break-words [overflow-wrap:anywhere] whitespace-pre-wrap select-text ${
                            isS1
                              ? 'ac-bubble-them bg-[#26292a] text-[#f2f5f4]'
                              : 'ac-bubble-me bg-[#2ee6c8] text-[#03231b]'
                          }`}>
                            {groupEnd && <BubbleTail side={isS1 ? 'them' : 'me'} />}
                            {deleted ? (
                              <span className={`inline-flex items-center gap-1.5 italic ${isS1 ? 'text-[#f2f5f4]/55' : 'text-[#03231b]/70'}`}>
                                <Ban className="w-3.5 h-3.5 shrink-0" />
                                <span>Mensagem apagada</span>
                              </span>
                            ) : (
                              <>
                                {isMessageAttachmentImage(msg) && (
                                  <img
                                    src={msg.attachment_url}
                                    alt={msg.attachment_name || 'Imagem'}
                                    className="block max-w-[260px] w-full rounded-[10px] mb-1 cursor-pointer"
                                    onClick={() => setViewingImage(msg.attachment_url || null)}
                                  />
                                )}
                                {msg.attachment_url && !isMessageAttachmentImage(msg) && (
                                  <a
                                    href={msg.attachment_url}
                                    download={msg.attachment_name || 'anexo'}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="flex items-center gap-[9px] py-0.5 hover:opacity-90"
                                  >
                                    <span className={`w-[34px] h-[34px] rounded-[9px] grid place-items-center shrink-0 ${isS1 ? 'bg-[rgba(46,230,200,0.12)] text-[#2ee6c8]' : 'bg-black/10 text-[#03231b]'}`}>
                                      <FileMiniIcon />
                                    </span>
                                    <span className="min-w-0">
                                      <b className="block text-[13.5px] max-w-[210px] truncate">{msg.attachment_name || 'Documento'}</b>
                                      <small className="text-[11px] opacity-65">{msg.attachment_size || 'Arquivo'}</small>
                                    </span>
                                  </a>
                                )}
                                {msg.content && (() => {
                                  const isExpanded = expandedMessageIds.has(msg.id);
                                  const { truncated, preview } = getTruncatedMessage(msg.content, LONG_MESSAGE_LIMIT);
                                  const displayText = truncated && !isExpanded ? preview : msg.content;
                                  return (
                                    <span className="break-words [overflow-wrap:anywhere]">
                                      {displayText}
                                      {truncated && (
                                        <>
                                          {' '}
                                          <button
                                            type="button"
                                            onClick={() => toggleExpandMessage(msg.id)}
                                            className={`inline font-bold underline underline-offset-2 cursor-pointer hover:opacity-80 ${
                                              isS1 ? 'text-[#2ee6c8]' : 'text-[#03231b]'
                                            }`}
                                          >
                                            {isExpanded ? 'Ler menos' : 'Ler mais'}
                                          </button>
                                        </>
                                      )}
                                    </span>
                                  );
                                })()}
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    </React.Fragment>
                  );
                })}
              </div>

              <div
                className="absolute left-0 right-0 bottom-0 z-20 px-4 pt-6 pb-3.5 flex justify-center pointer-events-none"
                style={{ background: 'linear-gradient(to top, #000000 45%, rgba(0,0,0,0.85) 75%, rgba(0,0,0,0))' }}
              >
                <div className="pointer-events-auto ac-glass rounded-full px-4 py-2 text-[12px] text-[#f2f5f4]/60 flex items-center gap-2">
                  <Lock className="w-3.5 h-3.5 text-[#2ee6c8] shrink-0" />
                  <span>Modo supervisão — apenas leitura</span>
                </div>
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-[#f2f5f4]/58">
              <div className="w-12 h-12 rounded-full bg-[#1b1d1c] grid place-items-center text-[#2ee6c8] mb-3">
                <Eye className="w-[21px] h-[21px]" />
              </div>
              <h3 className="text-[15px] font-semibold text-[#f2f5f4] mb-1">Selecione uma conversa</h3>
              <p className="text-[13px] text-[#f2f5f4]/36 max-w-xs">
                Escolha uma conversa entre dois alunos da sua turma ao lado para acompanhar.
              </p>
            </div>
          )}
        </section>
      </div>
    );
  }

  // ==================== LOADING CONSENT CHECK ====================
  if (currentUserRole === 'student' && checkingConsent) {
    return (
      <div className="flex-1 h-full min-h-0 w-full bg-black flex items-center justify-center p-8 text-[#f2f5f4]">
        <div className="text-center space-y-3">
          <div className="w-7 h-7 border-2 border-[#2ee6c8] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-[13px] text-[#f2f5f4]/58">Verificando acesso às conversas...</p>
        </div>
      </div>
    );
  }

  // ==================== MAIN CHAT SHELL (100% HTML DESIGN) ====================
  const activeMuted = isContactMuted(activeContact?.email);

  return (
    <div className="relative flex-1 h-full min-h-0 w-full bg-black text-[#f2f5f4] overflow-hidden font-sans text-[14px]">
      {/* Main flat 2-column app shell */}
      <main className="relative h-full w-full grid grid-cols-1 md:grid-cols-[320px_1fr] bg-black overflow-hidden">
        {/* ==================== SIDEBAR: LISTA ESTILO IPHONE ==================== */}
        <aside
          aria-label="Lista de conversas"
          onClick={() => {
            if (swipedEmail) setSwipedEmail(null);
          }}
          className={`${
            mobileShowSidebar ? 'flex' : 'hidden'
          } md:flex flex-col min-h-0 min-w-0 bg-black border-r-0 md:border-r md:border-white/[0.08] absolute inset-0 md:static h-full`}
        >
          {/* side-head */}
          <div className={`px-4 pt-4 pb-2.5 shrink-0 ${sidebarCollapsed ? 'md:pl-[52px]' : ''}`}>
            <div className="flex items-center gap-2">
              {showArchivedFolder ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setShowArchivedFolder(false);
                      setSwipedEmail(null);
                    }}
                    aria-label="Voltar para conversas"
                    className="w-8 h-8 -ml-1 rounded-full grid place-items-center text-[#2ee6c8] hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <h1 className="text-[19px] font-bold tracking-[-0.02em] m-0 text-[#f5f5f7]">Arquivadas</h1>
                  <span className="min-w-[20px] h-5 px-1.5 rounded-full inline-flex items-center justify-center text-[11.5px] font-semibold text-[#9a9aa2] bg-[#1C1C1F] tabular-nums">
                    {archivedContactsList.length}
                  </span>
                </>
              ) : (
                <>
                  <h1 className="text-[19px] font-bold tracking-[-0.02em] m-0 text-[#f5f5f7]">Conversas</h1>
                  <span className="min-w-[20px] h-5 px-1.5 rounded-full inline-flex items-center justify-center text-[11.5px] font-semibold text-[#9a9aa2] bg-[#1C1C1F] tabular-nums">
                    {activeFilteredContacts.length}
                  </span>
                  {totalUnreadCount > 0 && (
                    <span className="min-w-[20px] h-5 px-1.5 rounded-full inline-flex items-center justify-center text-[11px] font-bold bg-[#0FBF8F] text-white tabular-nums">
                      {totalUnreadCount > 99 ? '99+' : totalUnreadCount}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSheetSearch('');
                      setActiveSheet('new');
                    }}
                    aria-label="Nova conversa"
                    title="Nova conversa"
                    className="ml-auto w-8 h-8 rounded-full shrink-0 grid place-items-center text-[#03231b] bg-[#2ee6c8] hover:opacity-[0.88] active:scale-95 transition-all ac-ease cursor-pointer"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" className="w-4 h-4">
                      <path d="M12 5v14M5 12h14" />
                    </svg>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* iPhone-style search pill */}
          <label className="mx-4 mt-0.5 flex items-center gap-[7px] h-9 px-3 rounded-[11px] bg-[#1C1C1F] focus-within:ring-1 focus-within:ring-[rgba(46,230,200,0.45)] transition-shadow shrink-0">
            <Search className="w-[15px] h-[15px] text-[#6E6E76] shrink-0" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={showArchivedFolder ? 'Buscar em arquivadas' : 'Buscar'}
              autoComplete="off"
              className="flex-1 min-w-0 bg-transparent border-0 outline-0 text-[14px] text-[#f5f5f7] placeholder:text-[#6E6E76]"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  setSearchTerm('');
                  searchInputRef.current?.focus();
                }}
                aria-label="Limpar busca"
                className="w-[18px] h-[18px] rounded-full grid place-items-center bg-[#2C2C30] text-[#9a9aa2] hover:text-white shrink-0 cursor-pointer"
              >
                <X className="w-2.5 h-2.5 stroke-[3]" />
              </button>
            )}
          </label>

          {/* segmented filter control */}
          {!showArchivedFolder && (
            <div
              role="tablist"
              aria-label="Filtrar conversas"
              className="relative mx-4 mt-2.5 mb-1 h-8 p-[2px] rounded-full grid grid-cols-3 bg-[#1C1C1F] shrink-0"
            >
              <div
                className="absolute top-[2px] left-[2px] h-[calc(100%-4px)] w-[calc((100%-4px)/3)] rounded-full bg-[#2C2C30] transition-transform duration-300 ac-ease pointer-events-none"
                style={{ transform: `translateX(${filterIndex * 100}%)` }}
              />
              {(['todos', 'alunos', 'professores'] as const).map((tabKey) => {
                const isActive = contactFilter === tabKey;
                const label = tabKey === 'todos' ? 'Todos' : tabKey === 'alunos' ? 'Alunos' : 'Professores';
                return (
                  <button
                    key={tabKey}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setContactFilter(tabKey)}
                    className="relative z-[1] rounded-full text-[12.5px] font-medium transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span className={isActive ? 'text-[#2ee6c8]' : 'text-[#9a9aa2] hover:text-[#f5f5f7]'}>
                      {label}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* conv-list */}
          <div className="flex-1 overflow-y-auto px-2 pt-1.5 pb-3 ac-scroll min-h-0">
            {/* Teacher Supervision Shortcut */}
            {!showArchivedFolder && currentUserRole === 'teacher' && (
              <button
                type="button"
                onClick={() => {
                  setIsMonitoringMode(true);
                  setMobileShowSidebar(false);
                }}
                className="w-full flex gap-3 items-center text-left px-2.5 py-2.5 rounded-[14px] hover:bg-[#0d0f0e] transition-colors cursor-pointer"
              >
                <span className="w-[42px] h-[42px] rounded-full shrink-0 grid place-items-center bg-[#1C1C1F] text-[#2ee6c8]">
                  <Eye className="w-[18px] h-[18px]" />
                </span>
                <span className="flex-1 min-w-0 border-b border-white/[0.07] pb-2.5 -mb-2.5">
                  <span className="block text-[15px] font-semibold tracking-[-0.01em] truncate text-[#f5f5f7]">
                    Supervisão pedagógica
                  </span>
                  <span className="block mt-[1px] text-[13.5px] text-[#9a9aa2] truncate">
                    Ver chats dos alunos das turmas
                  </span>
                </span>
              </button>
            )}

            {/* Arquivadas Folder Row (matching screenshot) */}
            {!showArchivedFolder && archivedContactsList.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSwipedEmail(null);
                  setShowArchivedFolder(true);
                }}
                className="w-full flex items-center gap-3 text-left px-2.5 py-3 rounded-[14px] hover:bg-[#0d0f0e] transition-colors cursor-pointer"
              >
                <span className="w-[42px] h-7 grid place-items-center text-[#9a9aa2] shrink-0">
                  <Archive className="w-[19px] h-[19px]" />
                </span>
                <span className="flex-1 min-w-0 flex items-center justify-between gap-2 border-b border-white/[0.07] pb-3 -mb-3">
                  <span className="text-[15.5px] font-semibold text-[#f5f5f7]">Arquivadas</span>
                  {archivedUnreadCount > 0 ? (
                    <span className="min-w-[20px] h-[20px] px-1.5 rounded-full bg-[#0FBF8F] text-white text-[11px] font-bold inline-flex items-center justify-center tabular-nums shrink-0">
                      {archivedUnreadCount > 99 ? '99+' : archivedUnreadCount}
                    </span>
                  ) : (
                    <span className="text-[12.5px] text-[#6E6E76] tabular-nums shrink-0">
                      {archivedContactsList.length}
                    </span>
                  )}
                </span>
              </button>
            )}

            {loadingContacts ? (
              <div className="py-10 px-6 text-center text-[#9a9aa2]">
                <div className="w-6 h-6 border-2 border-[#2ee6c8] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
                <p className="text-[13px]">Carregando conversas...</p>
              </div>
            ) : filteredContacts.length === 0 ? (
              <div className="py-10 px-6 text-center text-[#9a9aa2]">
                <div className="w-12 h-12 mx-auto mb-3 rounded-full grid place-items-center text-[#2ee6c8] bg-[#1C1C1F]">
                  {showArchivedFolder ? (
                    <Archive className="w-[20px] h-[20px]" />
                  ) : (
                    <MessageCircle className="w-[21px] h-[21px]" />
                  )}
                </div>
                <h3 className="m-0 mb-1 text-[14.5px] font-semibold text-[#f5f5f7]">
                  {showArchivedFolder
                    ? 'Nenhuma conversa arquivada'
                    : searchTerm.trim()
                    ? 'Nenhuma conversa encontrada'
                    : contactFilter === 'alunos'
                    ? 'Nenhum aluno por aqui'
                    : 'Nenhuma conversa por aqui'}
                </h3>
                <p className="m-0 text-[13px] leading-normal text-[#6E6E76]">
                  {showArchivedFolder
                    ? 'Arraste uma conversa para a esquerda na lista principal para arquivá-la.'
                    : searchTerm.trim()
                    ? `Nada encontrado para “${searchTerm.trim()}”.`
                    : 'Quando um colega ou professor da sua turma entrar, a conversa aparece aqui.'}
                </p>
              </div>
            ) : (
              filteredContacts.map((contact, idx) => {
                const emailLower = contact.email.toLowerCase().trim();
                const isSelected = activeContact?.email.toLowerCase().trim() === emailLower;
                const useAlt = idx % 2 === 1;
                const muted = isContactMuted(contact.email);

                return (
                  <SwipeConversationRow
                    key={emailLower}
                    contact={contact}
                    isSelected={isSelected}
                    isLast={idx === filteredContacts.length - 1}
                    useAlt={useAlt}
                    muted={muted}
                    isArchivedView={showArchivedFolder}
                    isOpen={swipedEmail === emailLower}
                    onOpenChange={(open) => setSwipedEmail(open ? emailLower : null)}
                    onSelect={() => openChatWith(contact)}
                    onArchiveAction={() => handleArchiveToggle(contact, !showArchivedFolder)}
                    onDeleteAction={() => handleDeleteConversationRow(contact)}
                  />
                );
              })
            )}
          </div>
        </aside>

        {/* ==================== CHAT: CONVERSA ABERTA ==================== */}
        <section
          aria-label="Conversa aberta"
          className={`${
            !mobileShowSidebar ? 'flex ac-animate-slide md:animate-none' : 'hidden'
          } md:flex flex-col min-h-0 min-w-0 bg-black relative h-full z-[3] md:z-auto`}
        >
          {activeContact ? (
            <>
              {/* Floating glass chat-head */}
              <header
                className="absolute top-0 left-0 right-0 z-20 px-3 md:px-4 pt-3 pb-5 flex items-center gap-2.5 pointer-events-none"
                style={{ background: 'linear-gradient(to bottom, rgba(0,0,0,0.92), rgba(0,0,0,0))' }}
              >
                <button
                  type="button"
                  onClick={() => setMobileShowSidebar(true)}
                  aria-label="Voltar para as conversas"
                  className="md:hidden pointer-events-auto w-[38px] h-[38px] rounded-full grid place-items-center text-[#f2f5f4] shrink-0 ac-glass cursor-pointer"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5">
                    <path d="m14.5 5.5-6.5 6.5 6.5 6.5" />
                  </svg>
                </button>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenPop(null);
                    setActiveSheet('profile');
                  }}
                  aria-label="Informações do contato"
                  className="pointer-events-auto flex items-center gap-[9px] min-w-0 text-left py-[5px] pr-[13px] pl-[5px] rounded-full ac-glass hover:bg-[rgba(44,48,46,0.65)] transition-colors cursor-pointer"
                >
                  <span
                    className={`w-[34px] h-[34px] rounded-full shrink-0 grid place-items-center text-[12px] font-bold select-none ${
                      contacts.findIndex(c => c.email.toLowerCase().trim() === activeContact.email.toLowerCase().trim()) % 2 === 1
                        ? 'bg-[#3ec6e0] text-[#04222b]'
                        : 'bg-[#2ee6c8] text-[#03231b]'
                    }`}
                  >
                    {getInitials(activeContact.name)}
                  </span>
                  <span className="block min-w-0">
                    <span className="text-[15px] font-semibold tracking-[-0.015em] whitespace-nowrap overflow-hidden text-ellipsis flex items-center gap-1.5 text-[#f2f5f4]">
                      <span className="truncate">{activeContact.name}</span>
                      {activeMuted && (
                        <span className="text-[#f2f5f4]/36 shrink-0" title="Notificações silenciadas">
                          <BellOffIcon className="w-[13px] h-[13px]" />
                        </span>
                      )}
                    </span>
                    <span className="block text-[11.5px] text-[#2ee6c8] truncate leading-tight">
                      {getRoleChipLabel(activeContact)}
                    </span>
                  </span>
                  <span className="text-[#f2f5f4]/36 shrink-0 grid place-items-center" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" className="w-3.5 h-3.5">
                      <path d="m9.5 5.5 6.5 6.5-6.5 6.5" />
                    </svg>
                  </span>
                </button>

                <div className="pointer-events-auto flex gap-2 ml-auto shrink-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpenPop(null);
                      setActiveSheet('profile');
                    }}
                    aria-label="Informações do contato"
                    title="Informações"
                    className="w-[38px] h-[38px] rounded-full grid place-items-center text-[#f2f5f4] ac-glass hover:bg-[rgba(44,48,46,0.65)] hover:text-[#2ee6c8] transition-colors cursor-pointer"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.1} strokeLinecap="round" className="w-[18px] h-[18px]">
                      <circle cx="12" cy="12" r="9" />
                      <path d="M12 11v5" />
                      <circle cx="12" cy="8" r=".6" fill="currentColor" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpenPop(prev => (prev === 'more' ? null : 'more'));
                    }}
                    aria-label="Mais opções"
                    title="Mais opções"
                    className="w-[38px] h-[38px] rounded-full grid place-items-center text-[#f2f5f4] ac-glass hover:bg-[rgba(44,48,46,0.65)] hover:text-[#2ee6c8] transition-colors cursor-pointer"
                  >
                    <svg viewBox="0 0 24 24" fill="currentColor" className="w-[18px] h-[18px]">
                      <circle cx="5" cy="12" r="1.9" />
                      <circle cx="12" cy="12" r="1.9" />
                      <circle cx="19" cy="12" r="1.9" />
                    </svg>
                  </button>
                </div>

                {/* morePop */}
                {openPop === 'more' && (
                  <div
                    role="menu"
                    onClick={(e) => e.stopPropagation()}
                    className="pointer-events-auto absolute right-4 top-[calc(100%-12px)] z-30 rounded-[14px] p-[5px] min-w-[208px] ac-glass-pop ac-animate-pop"
                  >
                    <button
                      type="button"
                      onClick={handleToggleMute}
                      className="w-full flex items-center gap-2.5 text-left px-[11px] py-[9px] rounded-[9px] text-[13.5px] font-medium text-[#f2f5f4] hover:bg-white/[0.06] transition-colors cursor-pointer"
                    >
                      <BellOffIcon className="w-[17px] h-[17px] text-[#2ee6c8] shrink-0" />
                      <span>Silenciar notificações</span>
                      {activeMuted && (
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.8} strokeLinecap="round" strokeLinejoin="round" className="w-[15px] h-[15px] ml-auto text-[#2ee6c8]">
                          <path d="m4.5 12.5 5 5 10-11" />
                        </svg>
                      )}
                    </button>
                    <div className="h-px my-1 mx-2.5 bg-white/[0.08]" />
                    <button
                      type="button"
                      onClick={handleClearConversation}
                      className="w-full flex items-center gap-2.5 text-left px-[11px] py-[9px] rounded-[9px] text-[13.5px] font-medium text-[#ff9d9d] hover:bg-white/[0.06] transition-colors cursor-pointer"
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round" className="w-[17px] h-[17px] text-[#ff9d9d] shrink-0">
                        <path d="M3 6h18" />
                        <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
                      </svg>
                      <span>Limpar conversa</span>
                    </button>
                  </div>
                )}
              </header>

              {/* In-conversation search floating bar */}
              {inChatSearchOpen && (
                <div className="absolute top-[66px] left-3 right-3 md:left-4 md:right-4 z-20 flex items-center gap-2 px-3 py-1.5 rounded-full ac-glass-pop ac-animate-pop">
                  <Search className="w-4 h-4 text-[#2ee6c8] shrink-0" />
                  <input
                    ref={inChatSearchInputRef}
                    type="text"
                    value={inChatSearchQuery}
                    onChange={(e) => setInChatSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setInChatSearchOpen(false);
                        setInChatSearchQuery('');
                      } else if (e.key === 'Enter' && inChatSearchMatches.length > 0) {
                        e.preventDefault();
                        setInChatSearchMatchIdx(prev => (prev + 1) % inChatSearchMatches.length);
                      }
                    }}
                    placeholder="Buscar nesta conversa..."
                    autoFocus
                    className="flex-1 min-w-0 bg-transparent border-0 outline-0 text-[13.5px] text-[#f5f5f7] placeholder:text-[#6E6E76]"
                  />
                  {inChatSearchQuery.trim() && (
                    <span className="text-[11.5px] text-[#9a9aa2] tabular-nums shrink-0">
                      {inChatSearchMatches.length > 0
                        ? `${Math.min(inChatSearchMatchIdx + 1, inChatSearchMatches.length)}/${inChatSearchMatches.length}`
                        : '0'}
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={inChatSearchMatches.length === 0}
                    onClick={() => setInChatSearchMatchIdx(prev => (prev - 1 + inChatSearchMatches.length) % inChatSearchMatches.length)}
                    aria-label="Anterior"
                    className="w-6 h-6 rounded-full grid place-items-center text-[#9a9aa2] hover:text-white disabled:opacity-30 cursor-pointer shrink-0"
                  >
                    <ChevronUp className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={inChatSearchMatches.length === 0}
                    onClick={() => setInChatSearchMatchIdx(prev => (prev + 1) % inChatSearchMatches.length)}
                    aria-label="Próximo"
                    className="w-6 h-6 rounded-full grid place-items-center text-[#9a9aa2] hover:text-white disabled:opacity-30 cursor-pointer shrink-0"
                  >
                    <ChevronDown className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setInChatSearchOpen(false);
                      setInChatSearchQuery('');
                    }}
                    aria-label="Fechar busca"
                    className="w-6 h-6 rounded-full bg-white/[0.08] grid place-items-center text-[#9a9aa2] hover:text-white cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* messages feed (isolated z-0 stacking context so expanded messages/menus never overlap composer) */}
              <div
                ref={messagesContainerRef}
                className={`relative z-0 flex-1 overflow-y-auto overflow-x-hidden min-h-0 min-w-0 flex flex-col px-3.5 md:px-[26px] ${
                  inChatSearchOpen ? 'pt-[122px]' : 'pt-[86px]'
                } pb-[122px] bg-black ac-scroll`}
              >
                {loadingMessages ? (
                  <div className="my-auto py-12 text-center text-[13px] text-[#f2f5f4]/50">
                    <div className="w-6 h-6 border-2 border-[#2ee6c8] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
                    <p>Carregando mensagens...</p>
                  </div>
                ) : messages.length === 0 ? (
                  <>
                    <p className="text-center text-[12px] text-[#6E6E76] mt-2 mb-4 select-none">
                      <b className="font-semibold text-[#9A9AA2]">Hoje</b>
                    </p>
                    <div className="text-center text-[#6E6E76] text-[13.5px] py-11 px-6 leading-relaxed">
                      Nenhuma mensagem nesta conversa.<br />
                      Escreva a primeira abaixo.
                    </div>
                  </>
                ) : (
                  messages.map((msg, i) => {
                    const isMe = (msg.sender_email || '').toLowerCase().trim() === myEmailLower;
                    const deleted = isDeletedMessage(msg);
                    const prev = messages[i - 1];
                    const next = messages[i + 1];
                    const prevIsMe = prev ? (prev.sender_email || '').toLowerCase().trim() === myEmailLower : null;
                    const nextIsMe = next ? (next.sender_email || '').toLowerCase().trim() === myEmailLower : null;

                    const showDay = shouldShowDateSeparator(prev, msg);
                    const sep = showDay ? formatDateSeparator(msg.created_at) : null;
                    const groupStart = showDay || prevIsMe !== isMe;
                    const groupEnd = !next || shouldShowDateSeparator(msg, next) || nextIsMe !== isMe;

                    const reactionEntries = !deleted && msg.reactions
                      ? Object.entries(msg.reactions).filter(([, users]) => Array.isArray(users) && users.length > 0)
                      : [];
                    const hasReactions = reactionEntries.length > 0;
                    const isMenuOpen = activeMenuMessageId === msg.id;
                    const isEditing = !deleted && editingMessageId === msg.id;
                    const isSearchMatch = inChatSearchOpen && inChatSearchMatches.includes(msg.id);
                    const isCurrentSearchMatch = isSearchMatch && inChatSearchMatches[Math.min(inChatSearchMatchIdx, inChatSearchMatches.length - 1)] === msg.id;
                    const shouldPop = isMe && animatedMessageIdsRef.current.has(msg.id);
                    const isLastReadMyMsg = isMe && i === lastReadMyMessageIndex;
                    const isLastUnreadMyMsg = isMe && i === lastMyMessageIndex && !msg.is_read;
                    const activeIdx = contacts.findIndex(c => c.email.toLowerCase().trim() === activeContact.email.toLowerCase().trim());
                    const isAlt = activeIdx % 2 === 1;

                    return (
                      <React.Fragment key={msg.id}>
                        {showDay && sep && (
                          <p className={`text-center text-[12px] text-[#6E6E76] ${i === 0 ? 'mt-0 mb-[8px]' : 'mt-[14px] mb-[8px]'} shrink-0 select-none`}>
                            <b className="font-semibold text-[#9A9AA2]">{sep.boldPart}</b> {sep.timePart}
                          </p>
                        )}
                        <div
                          ref={(el) => {
                            messageNodeRefs.current[msg.id] = el;
                          }}
                          className={`flex group/row relative isolate min-w-0 w-full ${isMe ? 'justify-end' : 'justify-start'} ${
                            hasReactions ? 'mt-4' : groupStart ? 'mt-3' : 'mt-[2px]'
                          } ${isMenuOpen ? 'z-30' : 'z-0'}`}
                        >
                          {!isMe && (
                            groupEnd ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setOpenPop(null);
                                  setActiveSheet('profile');
                                }}
                                aria-label={`Ver perfil de ${msg.sender_name}`}
                                className={`relative z-10 w-[26px] h-[26px] rounded-full shrink-0 grid place-items-center text-[9.5px] font-bold self-end mr-[7px] select-none cursor-pointer hover:opacity-90 transition-opacity ${
                                  isAlt ? 'bg-[#3ec6e0] text-[#04222b]' : 'bg-[#2ee6c8] text-[#03231b]'
                                }`}
                              >
                                {getInitials(msg.sender_name)}
                              </button>
                            ) : (
                              <span className="w-[26px] shrink-0 mr-[7px]" />
                            )
                          )}

                          <div className={`min-w-0 max-w-[78%] md:max-w-[min(65%,520px)] flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                            {!isMe && groupStart && (
                              <div className="text-[11px] text-[#f2f5f4]/36 ml-3 mb-[3px]">
                                {msg.sender_name}
                              </div>
                            )}

                            <div className={`relative min-w-0 max-w-full flex items-center gap-1.5 ${isMe ? 'flex-row' : 'flex-row-reverse'}`}>
                              {/* Subtle hover action button outside bubble (hidden for deleted messages) */}
                              {!isEditing && !deleted && (
                                <div className="relative shrink-0">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setOpenPop(null);
                                      setActiveMenuMessageId(isMenuOpen ? null : msg.id);
                                    }}
                                    aria-label="Opções da mensagem"
                                    title="Opções da mensagem"
                                    className={`w-7 h-7 rounded-full grid place-items-center text-[#f2f5f4]/45 hover:text-[#2ee6c8] hover:bg-white/[0.07] transition-all cursor-pointer ${
                                      isMenuOpen ? 'opacity-100 bg-white/[0.08] text-[#2ee6c8]' : 'opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100'
                                    }`}
                                  >
                                    <svg viewBox="0 0 24 24" fill="currentColor" className="w-3.5 h-3.5">
                                      <circle cx="5" cy="12" r="1.9" />
                                      <circle cx="12" cy="12" r="1.9" />
                                      <circle cx="19" cy="12" r="1.9" />
                                    </svg>
                                  </button>

                                  {isMenuOpen && (
                                    <div
                                      onClick={(e) => e.stopPropagation()}
                                      className={`absolute ${i >= messages.length - 2 ? 'bottom-8' : 'top-8'} ${
                                        isMe ? 'right-0' : 'left-0'
                                      } z-40 rounded-[14px] p-1.5 min-w-[216px] ac-glass-pop ac-animate-pop`}
                                    >
                                      <div className="flex items-center justify-between gap-0.5 px-1 py-1">
                                        {REACTION_EMOJIS.map((emoji) => {
                                          const hasReacted = msg.reactions?.[emoji]?.includes(myEmailLower);
                                          return (
                                            <button
                                              key={emoji}
                                              type="button"
                                              onClick={() => handleToggleReaction(msg.id, emoji)}
                                              className={`w-8 h-8 rounded-[9px] text-[17px] grid place-items-center transition-transform hover:scale-110 cursor-pointer ${
                                                hasReacted ? 'bg-[rgba(46,230,200,0.2)]' : 'hover:bg-white/[0.07]'
                                              }`}
                                              title={`Reagir com ${emoji}`}
                                            >
                                              {emoji}
                                            </button>
                                          );
                                        })}
                                      </div>
                                      {isMe && (
                                        <>
                                          <div className="h-px my-1 mx-2 bg-white/[0.08]" />
                                          {!isMessageAttachmentImage(msg) && (
                                            <button
                                              type="button"
                                              onClick={() => handleStartEdit(msg)}
                                              className="w-full flex items-center gap-2.5 text-left px-2.5 py-2 rounded-[9px] text-[13px] font-medium text-[#f2f5f4] hover:bg-white/[0.06] transition-colors cursor-pointer"
                                            >
                                              <Pencil className="w-[15px] h-[15px] text-[#2ee6c8]" />
                                              <span>Editar mensagem</span>
                                            </button>
                                          )}
                                          <button
                                            type="button"
                                            onClick={() => handleDeleteMessage(msg.id)}
                                            className="w-full flex items-center gap-2.5 text-left px-2.5 py-2 rounded-[9px] text-[13px] font-medium text-[#ff9d9d] hover:bg-white/[0.06] transition-colors cursor-pointer"
                                          >
                                            <Trash2 className="w-[15px] h-[15px] text-[#ff9d9d]" />
                                            <span>Excluir mensagem</span>
                                          </button>
                                        </>
                                      )}
                                    </div>
                                  )}
                                </div>
                              )}

                              {/* Bubble */}
                              <div
                                onDoubleClick={() => {
                                  if (!isEditing && !deleted) handleToggleReaction(msg.id, '❤️');
                                }}
                                title={deleted ? undefined : 'Toque duas vezes para reagir'}
                                className={`relative min-w-0 max-w-full px-[13px] py-2 rounded-[18px] text-[14.5px] leading-[1.4] break-words [overflow-wrap:anywhere] whitespace-pre-wrap select-text transition-shadow ${
                                  isMe
                                    ? 'ac-bubble-me bg-[#2ee6c8] text-[#03231b]'
                                    : 'ac-bubble-them bg-[#26292a] text-[#f2f5f4]'
                                } ${shouldPop ? 'ac-bubble-pop' : ''} ${
                                  isEditing
                                    ? 'ring-2 ring-white/80 ring-offset-2 ring-offset-black'
                                    : isCurrentSearchMatch
                                    ? 'ring-2 ring-[#2ee6c8] ring-offset-2 ring-offset-black'
                                    : isSearchMatch
                                    ? 'ring-1 ring-[#2ee6c8]/60'
                                    : ''
                                }`}
                              >
                                {groupEnd && <BubbleTail side={isMe ? 'me' : 'them'} />}

                                {deleted ? (
                                  <span className={`inline-flex items-center gap-1.5 italic ${isMe ? 'text-[#03231b]/70' : 'text-[#f2f5f4]/55'}`}>
                                    <Ban className="w-3.5 h-3.5 shrink-0" />
                                    <span>Mensagem apagada</span>
                                  </span>
                                ) : (
                                  <>
                                    {isMessageAttachmentImage(msg) && (
                                      <img
                                        src={msg.attachment_url}
                                        alt={msg.attachment_name || 'Foto enviada'}
                                        onClick={() => setViewingImage(msg.attachment_url || null)}
                                        className="block max-w-[260px] w-full rounded-[10px] mt-[1px] mb-[3px] cursor-pointer hover:opacity-95 transition-opacity"
                                      />
                                    )}

                                    {msg.attachment_url && !isMessageAttachmentImage(msg) && (
                                      <a
                                        href={msg.attachment_url}
                                        download={msg.attachment_name || 'anexo'}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="flex items-center gap-[9px] py-[2px] hover:opacity-85 transition-opacity"
                                      >
                                        <span
                                          className={`w-[34px] h-[34px] rounded-[9px] grid place-items-center shrink-0 ${
                                            isMe ? 'bg-black/10 text-[#03231b]' : 'bg-[rgba(46,230,200,0.12)] text-[#2ee6c8]'
                                          }`}
                                        >
                                          {msg.attachment_type === 'docx' ? <FileCode className="w-[17px] h-[17px]" /> :
                                           msg.attachment_type === 'pptx' ? <Presentation className="w-[17px] h-[17px]" /> :
                                           msg.attachment_type === 'xlsx' ? <FileSpreadsheet className="w-[17px] h-[17px]" /> :
                                           msg.attachment_type === 'archive' ? <Archive className="w-[17px] h-[17px]" /> :
                                           <FileMiniIcon />}
                                        </span>
                                        <span className="min-w-0">
                                          <b className="block text-[13.5px] max-w-[210px] whitespace-nowrap overflow-hidden text-ellipsis">
                                            {msg.attachment_name || 'Documento'}
                                          </b>
                                          <small className="text-[11px] opacity-65">
                                            {msg.attachment_size || 'Arquivo'}
                                          </small>
                                        </span>
                                        <Download className="w-4 h-4 opacity-70 ml-1 shrink-0" />
                                      </a>
                                    )}

                                    {msg.content && (() => {
                                      const cleanText = censorProfanity(msg.content).censoredText;
                                      const isExpanded = expandedMessageIds.has(msg.id);
                                      const { truncated, preview } = getTruncatedMessage(cleanText, LONG_MESSAGE_LIMIT);
                                      const displayText = truncated && !isExpanded ? preview : cleanText;
                                      return (
                                        <span className="break-words [overflow-wrap:anywhere]">
                                          {displayText}
                                          {truncated && (
                                            <>
                                              {' '}
                                              <button
                                                type="button"
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  const willExpand = !expandedMessageIds.has(msg.id);
                                                  toggleExpandMessage(msg.id);
                                                  if (willExpand) {
                                                    requestAnimationFrame(() => {
                                                      const el = messageNodeRefs.current[msg.id];
                                                      el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                                                    });
                                                  }
                                                }}
                                                className={`inline font-bold underline underline-offset-2 cursor-pointer hover:opacity-80 transition-opacity ${
                                                  isMe ? 'text-[#03231b]' : 'text-[#2ee6c8]'
                                                }`}
                                              >
                                                {isExpanded ? 'Ler menos' : 'Ler mais'}
                                              </button>
                                            </>
                                          )}
                                        </span>
                                      );
                                    })()}
                                  </>
                                )}

                                {/* Floating reaction badge matching HTML */}
                                {hasReactions && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setActiveMenuMessageId(isMenuOpen ? null : msg.id);
                                    }}
                                    title="Reações da mensagem"
                                    className={`absolute -top-[13px] ${
                                      isMe ? '-left-[10px]' : '-right-[10px]'
                                    } z-[2] min-w-[25px] h-[25px] px-1 rounded-full inline-flex items-center justify-center gap-0.5 text-[12px] bg-[#2c2f2e] border border-white/10 shadow-[0_6px_16px_-6px_rgba(0,0,0,0.8)] cursor-pointer`}
                                  >
                                    {reactionEntries.map(([emoji, users]) => (
                                      <span key={emoji} className="inline-flex items-center gap-0.5">
                                        <span>{emoji}</span>
                                        {users.length > 1 && (
                                          <span className="text-[10px] font-semibold text-[#f2f5f4]/70 tabular-nums">
                                            {users.length}
                                          </span>
                                        )}
                                      </span>
                                    ))}
                                  </button>
                                )}
                              </div>
                            </div>
                            {!deleted && msg.is_edited && (
                              <span className="text-[11px] text-[#6E6E76] italic mt-0.5 px-1.5 select-none">
                                editada
                              </span>
                            )}
                            {isLastReadMyMsg && (
                              <ReadStatusLabel
                                isRead={true}
                                readTime={msg.read_at ? formatClockTime(msg.read_at) : readAtMap[msg.id]}
                              />
                            )}
                            {isLastUnreadMyMsg && (
                              <ReadStatusLabel isRead={false} />
                            )}
                          </div>
                        </div>
                      </React.Fragment>
                    );
                  })
                )}
              </div>

              {/* Floating composer-zone */}
              <div
                className="absolute left-0 right-0 bottom-0 z-20 px-4 pt-7 pb-3.5 pointer-events-none"
                style={{ background: 'linear-gradient(to top, #000000 46%, rgba(0,0,0,0.88) 74%, rgba(0,0,0,0))' }}
              >
                {/* Attach Popover */}
                {openPop === 'attach' && (
                  <div
                    role="menu"
                    onClick={(e) => e.stopPropagation()}
                    className="pointer-events-auto absolute left-4 bottom-[calc(100%-12px)] z-30 rounded-[14px] p-[5px] min-w-[208px] ac-glass-pop ac-animate-pop"
                  >
                    <button
                      type="button"
                      onClick={() => triggerAttachPicker('photo')}
                      className="w-full flex items-center gap-2.5 text-left px-[11px] py-[9px] rounded-[9px] text-[13.5px] font-medium text-[#f2f5f4] hover:bg-white/[0.06] transition-colors cursor-pointer"
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round" className="w-[17px] h-[17px] text-[#2ee6c8] shrink-0">
                        <rect x="3" y="3" width="18" height="18" rx="4" />
                        <circle cx="9" cy="9" r="2" />
                        <path d="m21 15-4.4-4.4a2 2 0 0 0-2.8 0L6 18.4" />
                      </svg>
                      <span>Foto ou vídeo</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => triggerAttachPicker('file')}
                      className="w-full flex items-center gap-2.5 text-left px-[11px] py-[9px] rounded-[9px] text-[13.5px] font-medium text-[#f2f5f4] hover:bg-white/[0.06] transition-colors cursor-pointer"
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round" className="w-[17px] h-[17px] text-[#2ee6c8] shrink-0">
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                        <path d="M14 2v6h6" />
                        <path d="M9 13h6M9 17h6" />
                      </svg>
                      <span>Documento</span>
                    </button>
                  </div>
                )}

                {/* Emoji Popover */}
                {openPop === 'emoji' && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="pointer-events-auto absolute right-4 bottom-[calc(100%-12px)] z-30 rounded-[14px] p-2.5 w-[288px] max-w-[calc(100vw-40px)] ac-glass-pop ac-animate-pop"
                  >
                    <div className="grid grid-cols-8 gap-[1px]">
                      {EMOJI_LIST.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => {
                            const el = composerRef.current;
                            const start = el?.selectionStart ?? messageInput.length;
                            const end = el?.selectionEnd ?? start;
                            setMessageInput(prev => prev.slice(0, start) + emoji + prev.slice(end));
                            requestAnimationFrame(() => el?.focus());
                          }}
                          className="text-[20px] h-[34px] rounded-[9px] grid place-items-center hover:bg-white/[0.07] transition-colors cursor-pointer"
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Editing message indicator bar */}
                {editingMessageId && (() => {
                  const editingMsg = messages.find(m => m.id === editingMessageId);
                  return (
                    <div className="pointer-events-auto mb-2 flex items-center gap-2.5 px-3 py-2 rounded-2xl ac-glass w-[calc(100%-51px)] max-w-[520px] ml-[51px] border border-[rgba(46,230,200,0.3)] ac-animate-pop">
                      <span className="w-7 h-7 rounded-full bg-[rgba(46,230,200,0.14)] text-[#2ee6c8] grid place-items-center shrink-0">
                        <Pencil className="w-3.5 h-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[11.5px] font-semibold text-[#2ee6c8] leading-tight">
                          Editando mensagem
                        </p>
                        <p className="text-[12.5px] text-[#f2f5f4]/65 truncate leading-tight mt-0.5">
                          {editingMsg?.content || ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleCancelEdit}
                        aria-label="Cancelar edição"
                        title="Cancelar edição"
                        className="w-6 h-6 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-[#f2f5f4]/70 hover:text-white grid place-items-center shrink-0 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })()}

                {/* Selected file preview chip */}
                {!editingMessageId && selectedFile && (
                  <div className="pointer-events-auto mb-2 flex items-center gap-2.5 p-2 pr-2.5 rounded-2xl ac-glass w-fit max-w-full">
                    {selectedFile.type === 'image' && selectedFile.previewUrl ? (
                      <img
                        src={selectedFile.previewUrl}
                        alt="Prévia"
                        className="w-9 h-9 rounded-[9px] object-cover shrink-0"
                      />
                    ) : (
                      <span className="w-9 h-9 rounded-[9px] bg-[rgba(46,230,200,0.12)] text-[#2ee6c8] grid place-items-center shrink-0">
                        <FileText className="w-[18px] h-[18px]" />
                      </span>
                    )}
                    <div className="min-w-0">
                      <p className="text-[12.5px] font-semibold text-[#f2f5f4] truncate max-w-[220px]">
                        {selectedFile.file.name}
                      </p>
                      <span className="text-[10.5px] text-[#f2f5f4]/50 tabular-nums">
                        {selectedFile.sizeFormatted}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedFile(null)}
                      aria-label="Remover anexo"
                      className="w-6 h-6 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-[#f2f5f4]/70 hover:text-white grid place-items-center shrink-0 cursor-pointer ml-1"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Composer Row */}
                <form onSubmit={handleSendMessage} className="pointer-events-auto flex items-end gap-[9px]">
                  <button
                    type="button"
                    disabled={Boolean(editingMessageId)}
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpenPop(prev => (prev === 'attach' ? null : 'attach'));
                    }}
                    aria-label="Anexar"
                    title="Anexar"
                    className={`w-[42px] h-[42px] rounded-full grid place-items-center shrink-0 text-[#f2f5f4] ac-glass transition-colors ${
                      editingMessageId
                        ? 'opacity-40 cursor-not-allowed'
                        : 'hover:text-[#2ee6c8] hover:bg-[rgba(44,48,46,0.65)] cursor-pointer'
                    }`}
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" className="w-5 h-5">
                      <path d="M12 5v14M5 12h14" />
                    </svg>
                  </button>

                  <div className="flex-1 min-w-0 flex items-end gap-[2px] p-1 rounded-[26px] ac-glass focus-within:border-[rgba(46,230,200,0.45)] transition-colors">
                    <textarea
                      ref={composerRef}
                      rows={1}
                      value={messageInput}
                      onChange={(e) => setMessageInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          handleSendMessage();
                        }
                        if (e.key === 'Escape' && editingMessageId) {
                          e.preventDefault();
                          handleCancelEdit();
                        }
                      }}
                      placeholder={
                        editingMessageId
                          ? 'Edite sua mensagem...'
                          : `Escreva uma mensagem para ${getShortDisplayName(activeContact.name)}...`
                      }
                      aria-label={editingMessageId ? 'Editar mensagem' : 'Escrever mensagem'}
                      className="flex-1 min-w-0 bg-transparent border-0 outline-0 resize-none text-[14.5px] leading-[1.4] text-[#f2f5f4] placeholder:text-[#f2f5f4]/36 pt-[9px] pb-[9px] pr-1 pl-3.5 max-h-[110px] athenas-chat-textarea"
                    />
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenPop(prev => (prev === 'emoji' ? null : 'emoji'));
                      }}
                      aria-label="Emojis"
                      title="Emojis"
                      className="w-9 h-9 rounded-full grid place-items-center shrink-0 text-[#f2f5f4]/58 hover:text-[#2ee6c8] hover:bg-white/[0.05] transition-colors cursor-pointer"
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round" className="w-[19px] h-[19px]">
                        <circle cx="12" cy="12" r="9.2" />
                        <path d="M8.2 14.2c.9 1.3 2.2 2 3.8 2s2.9-.7 3.8-2" />
                        <circle cx="9" cy="9.4" r=".7" fill="currentColor" stroke="none" />
                        <circle cx="15" cy="9.4" r=".7" fill="currentColor" stroke="none" />
                      </svg>
                    </button>
                    <button
                      type="submit"
                      disabled={editingMessageId ? !messageInput.trim() : (!messageInput.trim() && !selectedFile)}
                      aria-label={editingMessageId ? 'Salvar edição' : 'Enviar mensagem'}
                      title={editingMessageId ? 'Confirmar edição' : 'Enviar'}
                      className={`w-9 h-9 rounded-full grid place-items-center shrink-0 ac-send-spring active:scale-[0.92] ${
                        (editingMessageId ? messageInput.trim() : (messageInput.trim() || selectedFile))
                          ? 'text-white bg-[#0fbf8f] scale-100 opacity-100 cursor-pointer'
                          : 'text-white bg-[#0fbf8f] scale-[0.6] opacity-35 cursor-default'
                      }`}
                    >
                      {editingMessageId ? (
                        <Check className="w-[18px] h-[18px] stroke-[2.8]" />
                      ) : (
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" className="w-[17px] h-[17px]">
                          <path d="M12 19V5" />
                          <path d="m5.5 11.5 6.5-6.5 6.5 6.5" />
                        </svg>
                      )}
                    </button>
                  </div>
                </form>

                <input
                  ref={fileInputRef}
                  type="file"
                  hidden
                  onChange={handleFileChange}
                />
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-[#f2f5f4]/58 bg-black">
              <div className="w-12 h-12 rounded-full bg-[#1b1d1c] grid place-items-center text-[#2ee6c8] mb-3">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="w-[21px] h-[21px]">
                  <path d="M21 11.5a8.5 8.5 0 0 1-12.4 7.5L3 21l2-5.6A8.5 8.5 0 1 1 21 11.5z" />
                </svg>
              </div>
              <h3 className="text-[15px] font-semibold text-[#f2f5f4] mb-1">Selecione uma conversa</h3>
              <p className="text-[13px] text-[#f2f5f4]/36 max-w-xs leading-relaxed">
                Escolha um colega ou professor na lista ao lado para conversar.
              </p>
            </div>
          )}

          {/* Slide-up iOS Profile Sheet inside chat panel */}
          <ProfileSlideSheet
            open={activeSheet === 'profile'}
            contact={activeContact}
            isAlt={Boolean(
              activeContact &&
                contacts.findIndex(c => c.email.toLowerCase().trim() === activeContact.email.toLowerCase().trim()) % 2 === 1
            )}
            messageCount={messages.length}
            muted={activeMuted}
            onClose={() => setActiveSheet(null)}
            onFocusComposer={() => requestAnimationFrame(() => composerRef.current?.focus())}
            onToggleMute={handleToggleMute}
            onOpenSearch={() => {
              setInChatSearchOpen(true);
              requestAnimationFrame(() => inChatSearchInputRef.current?.focus());
            }}
          />
        </section>
      </main>

      {/* ==================== BOTTOM SHEET (NOVA CONVERSA) ==================== */}
      <div
        onClick={(e) => {
          if (e.target === e.currentTarget) setActiveSheet(null);
        }}
        className={`fixed inset-0 z-40 bg-black/60 grid place-items-end justify-center p-3.5 transition-opacity duration-250 ac-ease ${
          activeSheet === 'new' ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      >
        <div
          role="dialog"
          aria-modal="true"
          className={`w-[min(400px,100%)] rounded-[20px] px-2.5 pt-2.5 pb-3.5 ac-glass-sheet transition-transform duration-350 ac-ease max-h-[82vh] flex flex-col ${
            activeSheet === 'new' ? 'translate-y-0' : 'translate-y-5'
          }`}
        >
          <div className="w-9 h-1 rounded-full bg-white/[0.28] mx-auto mt-0.5 mb-3 shrink-0" />

          {activeSheet === 'new' && (
            <>
              <h2 className="mx-2 mb-[3px] text-[17px] font-bold tracking-[-0.015em] text-[#f2f5f4]">
                Nova conversa
              </h2>
              <p className="mx-2 mb-2.5 text-[13px] text-[#f2f5f4]/58">
                Escolha com quem você quer falar.
              </p>
              {contacts.length > 5 && (
                <label className="mx-2 mb-2 flex items-center gap-2 h-9 px-3 rounded-full bg-[#1b1d1c] shrink-0">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" className="w-3.5 h-3.5 text-[#f2f5f4]/36 shrink-0">
                    <circle cx="11" cy="11" r="7" />
                    <path d="m20 20-3.8-3.8" />
                  </svg>
                  <input
                    type="text"
                    value={sheetSearch}
                    onChange={(e) => setSheetSearch(e.target.value)}
                    placeholder="Filtrar contatos..."
                    className="flex-1 min-w-0 bg-transparent border-0 outline-0 text-[13px] text-[#f2f5f4] placeholder:text-[#f2f5f4]/36"
                  />
                </label>
              )}
              <div className="overflow-y-auto ac-scroll flex-1 min-h-0">
                {sheetContacts.length === 0 ? (
                  <p className="text-center text-[13px] text-[#f2f5f4]/40 py-6">Nenhum contato encontrado.</p>
                ) : (
                  sheetContacts.map((c, idx) => (
                    <button
                      key={c.email}
                      type="button"
                      onClick={() => {
                        setActiveSheet(null);
                        openChatWith(c);
                      }}
                      className="w-full flex gap-[11px] items-center text-left px-2.5 py-2 rounded-[14px] hover:bg-white/[0.04] transition-colors cursor-pointer"
                    >
                      <span
                        className={`w-[42px] h-[42px] rounded-full shrink-0 grid place-items-center text-[13px] font-bold ${
                          idx % 2 === 1 ? 'bg-[#3ec6e0] text-[#04222b]' : 'bg-[#2ee6c8] text-[#03231b]'
                        }`}
                      >
                        {getInitials(c.name)}
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-[14.5px] font-semibold tracking-[-0.01em] truncate text-[#f2f5f4]">
                          {c.name}
                        </span>
                        <span className="inline-flex items-center mt-1 px-[7px] py-[1.5px] rounded-full text-[10.5px] font-semibold text-[#2ee6c8] bg-[rgba(46,230,200,0.1)]">
                          {getRoleChipLabel(c)}
                        </span>
                      </span>
                    </button>
                  ))
                )}
              </div>
            </>
          )}

        </div>
      </div>

      {/* ==================== TOAST ==================== */}
      <div
        className={`fixed left-1/2 bottom-5 z-[60] flex items-center gap-3.5 px-4 py-2.5 rounded-full text-[13.5px] font-medium whitespace-nowrap ac-glass-pop transition-transform duration-400 ac-ease ${
          toastState.show ? '-translate-x-1/2 translate-y-0' : '-translate-x-1/2 translate-y-[70px] pointer-events-none'
        }`}
      >
        <span className="text-[#f2f5f4]">{toastState.text}</span>
        {toastState.actionLabel && (
          <button
            type="button"
            onClick={() => {
              hideToast();
              if (toastState.onAction) toastState.onAction();
            }}
            className="text-[#2ee6c8] font-bold hover:opacity-85 cursor-pointer"
          >
            {toastState.actionLabel}
          </button>
        )}
      </div>

      {/* ==================== PROFANITY WARNING BANNER ==================== */}
      <AnimatePresence>
        {showProfanityAlert && (
          <motion.div
            initial={{ opacity: 0, y: -20, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -20, scale: 0.96 }}
            className="fixed top-4 left-1/2 -translate-x-1/2 z-[250] max-w-md w-[92%] sm:w-auto px-4 py-3 rounded-2xl bg-[#161817]/95 border border-rose-500/45 shadow-2xl backdrop-blur-xl flex items-center justify-between gap-3 text-rose-200"
          >
            <div className="flex items-center gap-2.5">
              <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0" />
              <p className="text-[13px] font-semibold text-[#f2f5f4]">
                Evite palavras ofensivas neste ambiente escolar.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowProfanityAlert(false)}
              className="p-1 text-[#f2f5f4]/50 hover:text-white rounded-full cursor-pointer shrink-0"
              aria-label="Fechar aviso"
            >
              <X className="w-4 h-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ==================== STUDENT CONSENT MODAL ==================== */}
      <AnimatePresence>
        {showConsentModal && !checkingConsent && currentUserRole === 'student' && (
          <div className="fixed inset-0 z-[300] bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              className="max-w-md w-full ac-glass-sheet rounded-[24px] p-6 space-y-4 text-[#f2f5f4]"
            >
              <div className="flex items-start gap-3.5">
                <div className="w-11 h-11 rounded-full bg-[rgba(46,230,200,0.12)] text-[#2ee6c8] grid place-items-center shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <span className="text-[11px] font-semibold text-[#2ee6c8] block">
                    Ambiente monitorado
                  </span>
                  <h2 className="text-[17px] font-bold tracking-[-0.015em] text-[#f2f5f4] mt-0.5">
                    Termo de Uso e Convivência
                  </h2>
                </div>
              </div>

              <div className="space-y-2.5 text-[13px] text-[#f2f5f4]/70 leading-relaxed bg-[#1b1d1c]/80 p-4 rounded-[16px]">
                <p>
                  Este é um espaço pedagógico para dúvidas, trabalhos e estudos da sua turma.
                </p>
                <p>
                  <strong className="text-[#f2f5f4]">Supervisão contínua:</strong> todas as mensagens e anexos podem ser acompanhados por professores e responsáveis.
                </p>
                <p>
                  <strong className="text-[#f2f5f4]">Conduta respeitosa:</strong> não é permitido conteúdo ofensivo, bullying ou material inapropriado.
                </p>
              </div>

              <label className="flex items-center gap-2.5 cursor-pointer select-none text-[13px] text-[#f2f5f4]/75">
                <input
                  type="checkbox"
                  checked={dontShowAgain}
                  onChange={(e) => setDontShowAgain(e.target.checked)}
                  className="w-4 h-4 rounded accent-[#2ee6c8] cursor-pointer"
                />
                <span>Não mostrar este aviso novamente</span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onBackToHome?.()}
                  className="px-4 py-2 rounded-full text-[13px] font-semibold bg-[#1b1d1c] hover:bg-[#242726] text-[#f2f5f4]/80 transition-colors cursor-pointer"
                >
                  Voltar
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (dontShowAgain) {
                      await setChatConsentDismissedInDb(myEmailLower);
                    }
                    setShowConsentModal(false);
                  }}
                  className="px-5 py-2 rounded-full text-[13px] font-bold bg-[#2ee6c8] hover:opacity-90 text-[#03231b] transition-opacity cursor-pointer inline-flex items-center gap-1.5"
                >
                  <Check className="w-4 h-4 stroke-[2.8]" />
                  <span>Aceitar e Entrar</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ==================== IMAGE LIGHTBOX ==================== */}
      <AnimatePresence>
        {viewingImage && (
          <div
            onClick={() => setViewingImage(null)}
            className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-black/92 backdrop-blur-md"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.94 }}
              onClick={(e) => e.stopPropagation()}
              className="relative max-w-4xl w-full max-h-[90vh] flex flex-col items-center justify-center"
            >
              <button
                type="button"
                onClick={() => setViewingImage(null)}
                aria-label="Fechar imagem"
                className="absolute top-2 right-2 w-9 h-9 rounded-full ac-glass text-white grid place-items-center z-10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
              <img
                src={viewingImage}
                alt="Imagem expandida"
                className="max-h-[85vh] max-w-full object-contain rounded-2xl"
              />
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
