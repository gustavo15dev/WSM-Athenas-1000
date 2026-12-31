import React, { useState, useRef, useEffect } from 'react';
import { 
  Send, Sparkles, Bot, User, Trash2, HelpCircle, Loader2, 
  History, Plus, MessageSquare, Mic, ArrowUp, X, MicOff, 
  Paperclip, PanelLeftClose, PanelLeft, Search, Pin, Copy, Check, Headphones,
  Globe, Brain, ChevronRight, ChevronDown, BookOpen, GraduationCap, Clock
} from 'lucide-react';
import { supabase } from '../supabase';
import AthenasMarkdownRenderer from './AthenasMarkdownRenderer';
import AthenasAnimatedMarkdown from './AthenasAnimatedMarkdown';
import { motion, AnimatePresence } from 'motion/react';
import { checkFastSafetyViolation } from '../utils/safetyCheck';
import { WebSource, extractSourcesFromContent } from '../utils/tavilyAgent';
import SourcesDrawer from './SourcesDrawer';
import { 
  InteractiveQuizModal, 
  QuizLauncherCard, 
  extractQuizData, 
  stripQuizDataTag, 
  QuizData 
} from './InteractiveQuizModal';
import { matchesStudentTarget, matchesStudentExam } from '../utils/targetMatcher';
import { areTurmasMatching } from '../utils/profileDb';
import { parseExamSettings, formatExamDateDisplay } from '../utils/examSettings';

declare global {
  interface Window {
    MathJax?: {
      typesetPromise?: (elements?: any[]) => Promise<void>;
      typeset?: (elements?: any[]) => void;
      typesetClear?: (elements?: any[]) => void;
    };
  }
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: Date;
  attachments?: Array<{ name: string; type: string; data: string; size: number }>;
  sources?: WebSource[];
  isGenerating?: boolean;
  isDelayed?: boolean;
  startTime?: number;
  thinkingTimeSeconds?: number;
  reasoning?: string;
  shouldAnimate?: boolean;
}

const extractThinkingTimeFromContent = (rawText: string): { cleanText: string; thinkingSeconds?: number; reasoning?: string } => {
  if (!rawText) return { cleanText: '' };
  let text = rawText;
  let thinkingSeconds: number | undefined;
  let reasoning: string | undefined;

  const timeMatch = text.match(/\[\[THINKING_TIME:([\d.]+)\]\]/);
  if (timeMatch) {
    const sec = parseFloat(timeMatch[1]);
    thinkingSeconds = isNaN(sec) ? undefined : sec;
    text = text.replace(/\[\[THINKING_TIME:[\d.]+\]\]/g, '').trim();
  }

  const reasoningMatch = text.match(/\[\[REASONING_CONTENT:([\s\S]*?)\]\]/);
  if (reasoningMatch) {
    reasoning = reasoningMatch[1].trim();
    text = text.replace(/\[\[REASONING_CONTENT:[\s\S]*?\]\]/g, '').trim();
  } else {
    const thinkTagMatch = text.match(/<think>([\s\S]*?)<\/think>/i);
    if (thinkTagMatch) {
      reasoning = thinkTagMatch[1].trim();
      text = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    }
  }

  return { cleanText: text, thinkingSeconds, reasoning };
};

const ThinkingGridStyles = () => (
  <style>{`
    @keyframes thinkingBlinkDark {
      0% {
        background-color: #262626;
        box-shadow: none;
      }
      20% {
        background-color: #262626;
      }
      30% {
        background-color: #10B981;
        box-shadow: 0 0 6px rgba(16, 185, 129, 0.5);
      }
      55% {
        background-color: #10B981;
        box-shadow: 0 0 6px rgba(16, 185, 129, 0.5);
      }
      75% {
        background-color: #262626;
        box-shadow: none;
      }
      100% {
        background-color: #262626;
      }
    }

    .thinking-grid-3x3 {
      display: grid;
      grid-template-columns: repeat(3, 7px);
      grid-template-rows: repeat(3, 7px);
      gap: 2.5px;
    }

    .thinking-cell-animated {
      width: 7px;
      height: 7px;
      border-radius: 2px;
      background: #262626;
      animation: thinkingBlinkDark 1.8s ease-in-out infinite both;
      will-change: background-color, box-shadow;
    }

    .thinking-cell-done {
      width: 7px;
      height: 7px;
      border-radius: 2px;
      background: #10B981;
      opacity: 0.9;
    }
  `}</style>
);

function GeneratingIndicator({ startTime, isDelayed }: { startTime?: number; isDelayed?: boolean }) {
  const [elapsed, setElapsed] = useState<string>('0.0s');

  useEffect(() => {
    const start = startTime || Date.now();
    const update = () => {
      const sec = Math.max(0, (Date.now() - start) / 1000).toFixed(1);
      setElapsed(`${sec}s`);
    };
    update();
    const interval = setInterval(update, 100);
    return () => clearInterval(interval);
  }, [startTime]);

  const cellDelays: Record<number, string> = {
    0: "0s",
    1: "0.09s",
    2: "0.18s",
    5: "0.27s",
    8: "0.36s",
    7: "0.45s",
    6: "0.54s",
    3: "0.63s",
    4: "0.72s"
  };

  return (
    <div className="flex items-center gap-3 my-1.5 py-0.5 select-none animate-fadeIn transition-all duration-300">
      <ThinkingGridStyles />
      <div className="thinking-grid-3x3 shrink-0">
        {Array.from({ length: 9 }).map((_, idx) => (
          <div
            key={idx}
            className="thinking-cell-animated"
            style={{ animationDelay: cellDelays[idx] }}
          />
        ))}
      </div>
      <div className="text-xs sm:text-sm font-bold text-neutral-200 tracking-tight leading-none font-sans">
        {isDelayed ? "Gerando Resposta (alta demanda)..." : "Gerando Resposta"}
      </div>
      <div className="text-xs sm:text-sm font-mono text-neutral-400 leading-none tabular-nums font-normal">
        {elapsed}
      </div>
    </div>
  );
}

function ThinkingDoneHeader({ seconds, reasoning }: { seconds?: number; reasoning?: string }) {
  const [isExpanded, setIsExpanded] = useState<boolean>(false);

  if ((seconds === undefined || seconds <= 0) && !reasoning) return null;

  const hasReasoning = Boolean(reasoning && reasoning.trim());

  return (
    <div className="my-1.5 animate-fadeIn select-none w-full">
      <button
        type="button"
        onClick={() => hasReasoning && setIsExpanded(prev => !prev)}
        disabled={!hasReasoning}
        className={`flex items-center gap-2.5 py-0.5 group ${
          hasReasoning ? 'cursor-pointer hover:opacity-90' : 'cursor-default'
        }`}
      >
        <ThinkingGridStyles />
        <div className="thinking-grid-3x3 shrink-0">
          {Array.from({ length: 9 }).map((_, idx) => (
            <div key={idx} className="thinking-cell-done" />
          ))}
        </div>
        <div className="text-xs sm:text-sm font-medium text-neutral-300 tracking-tight leading-none font-sans flex items-center gap-1.5">
          <span>Pensou por</span>
          <span className="font-mono font-bold text-emerald-400 leading-none tabular-nums">
            {(seconds || 0).toFixed(1)}s
          </span>
        </div>

        {hasReasoning && (
          <div className="p-0.5 rounded text-neutral-500 group-hover:text-neutral-300 transition-colors ml-0.5">
            {isExpanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-neutral-400 group-hover:text-neutral-200" />
            )}
          </div>
        )}
      </button>

      {/* Expandable Reasoning Card */}
      {hasReasoning && isExpanded && (
        <div className="mt-2.5 p-3.5 bg-[#0e2118]/25 border border-emerald-500/30 rounded-2xl animate-fadeIn transition-all duration-300 max-w-2xl select-text prose-reasoning">
          <style>{`
            .prose-reasoning p, .prose-reasoning li, .prose-reasoning span, .prose-reasoning div {
              font-size: 12px !important;
              color: #889891 !important; /* Soft, desaturated gray-green */
              line-height: 1.6 !important;
            }
            .prose-reasoning strong, .prose-reasoning b {
              font-weight: 700 !important;
              color: #a4b4ad !important; /* Soft pronounced bold text */
            }
          `}</style>
          <AthenasMarkdownRenderer content={reasoning || ""} />
        </div>
      )}
    </div>
  );
}

interface ChatSession {
  id: string;
  user_email: string;
  title: string;
  created_at: string;
  is_pinned?: boolean; // dynamic support
}

// Interactive Copy Button for code snippets or message blocks
function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.warn("Failed to copy text", err);
    }
  };

  return (
    <button
      onClick={handleCopy}
      className="p-1 rounded-lg bg-neutral-900 border border-neutral-800 hover:border-emerald-500/30 text-neutral-400 hover:text-white transition-all cursor-pointer flex items-center justify-center"
      title="Copiar resposta"
    >
      {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
    </button>
  );
}

const LOGO_OPEN = "https://res.cloudinary.com/dqx8p8orf/image/upload/f_auto/q_auto/gallery_image_20260927_114822-sem-mexer-em-mais-nada-nesse-boneco-mantenha-a-con-removebg-preview_3_ewaz6x.png";
const LOGO_CLOSED = "https://res.cloudinary.com/dqx8p8orf/image/upload/f_auto/q_auto/boneco_olhos_fechados_cutout_1_mmguon.png";

const sanitizeAndNormalizeContent = (text: string) => {
  if (!text) return '';
  return text
    .normalize('NFC')
    .replace(/áôÁêâôÁê/g, '')
    .replace(/[\uFFFD]/g, '');
};

/**
 * Highlights @ mentions in bold verde-água tags.
 * Supports @[Nome da Prova], @NomeDaProva, or exact titles from knownExamTitles.
 */
export function renderHighlightedMentions(text: string, knownTitles: string[] = []): React.ReactNode {
  if (!text) return null;

  const validTitles = (knownTitles || [])
    .map(t => (t || '').trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);

  let patternStr: string;
  if (validTitles.length > 0) {
    const escapedTitles = validTitles
      .map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('|');
    patternStr = `(@\\[[^\\]]+\\]|@(?:${escapedTitles})|@[\\wÀ-ÿ0-9._-]+)`;
  } else {
    patternStr = `(@\\[[^\\]]+\\]|@[\\wÀ-ÿ0-9._-]+(?:\\s+[\\wÀ-ÿ0-9._-]+)*)`;
  }

  const parts = text.split(new RegExp(patternStr, 'g'));

  return parts.map((part, idx) => {
    if (!part) return null;
    if (part.startsWith('@')) {
      const cleanTitle = part.replace(/^@\[?/, '').replace(/\]?$/, '').trim();
      return (
        <span 
          key={idx} 
          className="inline-flex items-center gap-1 font-bold text-emerald-300 bg-emerald-950/80 border border-emerald-500/40 px-2 py-0.5 rounded-lg shadow-xs my-0.5 align-middle select-text"
          title={`Prova/Simulado Selecionado: ${cleanTitle}`}
        >
          <span className="text-emerald-400 font-extrabold text-[13px]">@</span>
          <span className="truncate max-w-[280px]">{cleanTitle}</span>
        </span>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

const ChatMessageItem = React.memo(({ 
  msg,
  onOpenSources,
  onStartQuiz,
  onAnimationComplete,
  onAnimationTick,
  isBlinking = false,
  knownExamTitles = []
}: { 
  msg: ChatMessage;
  onOpenSources?: (sources: WebSource[], targetUrl?: string) => void;
  onStartQuiz?: (quiz: QuizData) => void;
  onAnimationComplete?: (msgId: string) => void;
  onAnimationTick?: () => void;
  isBlinking?: boolean;
  knownExamTitles?: string[];
}) => {
  const [copied, setCopied] = useState(false);
  const isAssistant = msg.role === 'assistant';
  const isAnimating = Boolean(msg.shouldAnimate && !msg.isGenerating);
  const quizData = React.useMemo(() => isAssistant ? extractQuizData(msg.content) : null, [isAssistant, msg.content]);
  const cleanedContent = React.useMemo(() => isAssistant ? stripQuizDataTag(msg.content) : msg.content, [isAssistant, msg.content]);
  const normalizedContent = React.useMemo(() => sanitizeAndNormalizeContent(cleanedContent), [cleanedContent]);

  const handleSelectSource = React.useCallback((source: WebSource) => {
    if (onOpenSources) {
      onOpenSources(msg.sources || [source], source.url);
    }
  }, [onOpenSources, msg.sources]);

  const handleAnimDone = React.useCallback(() => {
    if (onAnimationComplete) {
      onAnimationComplete(msg.id);
    }
  }, [onAnimationComplete, msg.id]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(sanitizeAndNormalizeContent(cleanedContent || msg.content));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.warn("Failed to copy text", err);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: "easeOut" }}
      className="w-full py-2 px-4 flex justify-center"
    >
      <div className={`w-full max-w-3xl flex ${isAssistant ? 'justify-start' : 'justify-end'}`}>
        {!isAssistant ? (
          /* USER MESSAGE: Aligned Right inside centered max-w-3xl container */
          <div className="flex flex-col items-end max-w-[85%] sm:max-w-[75%] md:max-w-xl group">
            <div className="bg-[#1b4332]/90 hover:bg-[#1b4332] text-emerald-50 border border-emerald-500/25 px-4.5 py-2.5 rounded-[22px] rounded-tr-md shadow-md transition-colors select-text">
              {(() => {
                const cleaned = (msg.content || '')
                  .replace(/\n\n---\n\*Arquivos Enviados:\*[\s\S]*/gi, '')
                  .replace(/\*Arquivos Enviados:\*[\s\S]*/gi, '')
                  .trim();
                const displayText = cleaned === "Análise de arquivos anexados." ? "" : cleaned;
                return displayText ? (
                  <p className="whitespace-pre-wrap text-[14px] md:text-[14.5px] leading-relaxed break-words font-medium">
                    {renderHighlightedMentions(displayText, knownExamTitles)}
                  </p>
                ) : null;
              })()}

              {/* Attachments */}
              {msg.attachments && msg.attachments.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-2 mt-2 border-t border-emerald-500/20">
                  {msg.attachments.map((file, fIdx) => {
                    const isImg = file.type?.startsWith('image/') || /\.(jpg|jpeg|png|gif|webp|svg)$/i.test(file.name);
                    if (isImg) {
                      return (
                        <div 
                          key={fIdx} 
                          className="overflow-hidden rounded-xl border border-emerald-500/30 shadow bg-black/40 max-w-[240px] cursor-zoom-in group/img relative"
                          onClick={() => window.dispatchEvent(new CustomEvent('wsm-open-image-fullscreen', { detail: file.data }))}
                          title="Ver em tela cheia"
                        >
                          <img 
                            src={file.data} 
                            alt={file.name} 
                            className="w-full max-h-[200px] object-cover group-hover/img:scale-105 transition-transform duration-300"
                            referrerPolicy="no-referrer"
                          />
                        </div>
                      );
                    }
                    const parts = file.name.split('.');
                    const ext = parts.length > 1 ? parts[parts.length - 1].toUpperCase() : 'DOC';
                    return (
                      <div key={fIdx} className="px-3 py-1.5 bg-black/30 border border-emerald-500/20 rounded-xl text-[11px] font-mono text-emerald-200 flex items-center gap-2">
                        <span>{file.name}</span>
                        <span className="text-[9px] opacity-70">({formatFileSize(file.size)})</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : (
          /* ASSISTANT (AI) MESSAGE: Aligned Left inside centered max-w-3xl container, Transparent Dark Background, Sources Button + Copy Button */
          <div className="flex flex-col items-start max-w-full md:max-w-2xl w-full space-y-2">
            
            {/* Header: borderless mascot image and name */}
            <div className="flex items-center gap-2">
              <div className="w-6 h-6 flex items-center justify-center shrink-0 overflow-hidden">
                <img
                  src={isBlinking ? LOGO_CLOSED : LOGO_OPEN}
                  alt="Athenas"
                  referrerPolicy="no-referrer"
                  className="w-7 h-7 max-w-none object-contain select-none transition-all duration-75"
                />
              </div>
              <span className="text-[11px] font-bold tracking-wide uppercase text-neutral-400 font-mono">
                Athenas AI
              </span>
            </div>

            {/* When finished generating and thinking duration exists, show "Pensou por X.Xs" above response */}
            {!msg.isGenerating && ((msg.thinkingTimeSeconds !== undefined && msg.thinkingTimeSeconds > 0) || msg.reasoning) && (
              <ThinkingDoneHeader seconds={msg.thinkingTimeSeconds} reasoning={msg.reasoning} />
            )}

            {/* Message Body (Transparent background, no card borders) */}
            <div className="text-neutral-200 text-[14px] md:text-[14.5px] leading-relaxed antialiased select-text pl-0.5 w-full">
              {normalizedContent ? (
                <AthenasAnimatedMarkdown
                  content={normalizedContent}
                  sources={msg.sources}
                  onSelectSource={handleSelectSource}
                  animate={isAnimating && !msg.isGenerating}
                  onComplete={handleAnimDone}
                  onTick={onAnimationTick}
                />
              ) : null}

              {/* Card interativo largo do Quiz quando gerado pela IA */}
              {quizData && !isAnimating && !msg.isGenerating && (
                <div className="athenas-anim-actions-in">
                  <QuizLauncherCard 
                    quiz={quizData} 
                    onStart={() => onStartQuiz && onStartQuiz(quizData)} 
                  />
                </div>
              )}

              {/* Real-time generating indicator with 3x3 animated grid + live timer */}
              {msg.isGenerating && (
                <GeneratingIndicator startTime={msg.startTime} isDelayed={msg.isDelayed} />
              )}
            </div>

            {/* Action Bar Beneath AI Message: Sources Button (if available) + Copy Button (Only shown when generation and typing animation completed) */}
            {!msg.isGenerating && !isAnimating && msg.content && (
              <div className="flex items-center gap-2 pt-1 text-neutral-500 pl-0.5 athenas-anim-actions-in">
                {msg.sources && msg.sources.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onOpenSources && onOpenSources(msg.sources!)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-neutral-900 border border-neutral-800 hover:border-emerald-500/40 text-neutral-300 hover:text-emerald-300 text-xs font-medium transition-all cursor-pointer shadow-xs group"
                    title="Ver todas as fontes consultadas pela IA"
                  >
                    <Globe className="w-3.5 h-3.5 text-emerald-400 group-hover:rotate-12 transition-transform" />
                    <span>{msg.sources.length} {msg.sources.length === 1 ? 'fonte' : 'fontes'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleCopy}
                  className="p-1.5 rounded-lg hover:bg-neutral-900/80 hover:text-neutral-200 transition-colors cursor-pointer flex items-center gap-1.5 text-xs text-neutral-400 hover:text-neutral-200"
                  title={copied ? "Copiado!" : "Copiar resposta"}
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      <span className="text-[10px] text-emerald-400 font-mono">Copiado!</span>
                    </>
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </motion.div>
  );
});
ChatMessageItem.displayName = 'ChatMessageItem';

// Helper to format file sizes accurately
const formatFileSize = (bytes?: number): string => {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

interface WsmChatProps {
  userEmail: string;
  userRole: 'student' | 'teacher';
  studyExamTheme?: string;
  studyExamContent?: string;
  onClearStudyTheme?: () => void;
  exams?: any[];
  mockExams?: any[];
  userTurma?: string;
}

export default function WsmChat({ 
  userEmail, 
  userRole, 
  studyExamTheme, 
  studyExamContent, 
  onClearStudyTheme,
  exams = [],
  mockExams = [],
  userTurma = ''
}: WsmChatProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [isBlinking, setIsBlinking] = useState(false);
  const [activeQuiz, setActiveQuiz] = useState<QuizData | null>(null);

  const [isHoveringThinkingBtn, setIsHoveringThinkingBtn] = useState(false);
  const [showThinkingNoticeBriefly, setShowThinkingNoticeBriefly] = useState(false);

  const [internalExams, setInternalExams] = useState<any[]>(exams || []);
  const [internalMockExams, setInternalMockExams] = useState<any[]>(mockExams || []);
  const [studentVirtualClassIds, setStudentVirtualClassIds] = useState<string[]>([]);

  // Load student virtual class identifiers for accurate target matching
  useEffect(() => {
    if (userRole === 'student' && userEmail) {
      const fetchClasses = async () => {
        try {
          const cleanEmail = userEmail.toLowerCase().trim();
          const { data: vClasses } = await supabase
            .from('wsm_virtual_classes')
            .select('*');
          if (vClasses) {
            const ids: string[] = [];
            vClasses.forEach((vc: any) => {
              let emails: string[] = [];
              if (Array.isArray(vc.student_emails)) emails = vc.student_emails.map((e: any) => String(e).toLowerCase().trim());
              else if (typeof vc.student_emails === 'string') {
                try {
                  const parsed = JSON.parse(vc.student_emails);
                  if (Array.isArray(parsed)) emails = parsed.map((e: any) => String(e).toLowerCase().trim());
                } catch {
                  emails = vc.student_emails.split(',').map((s: string) => s.trim().toLowerCase()).filter(Boolean);
                }
              }
              const inEmails = emails.includes(cleanEmail);
              const matchesCohort = userTurma ? areTurmasMatching(vc.name, userTurma) || vc.access_code === userTurma : false;
              if (inEmails || matchesCohort) {
                if (vc.id) ids.push(vc.id);
                if (vc.name) ids.push(vc.name);
                if (vc.access_code) ids.push(vc.access_code);
              }
            });
            if (userTurma) ids.push(userTurma);
            setStudentVirtualClassIds(Array.from(new Set(ids)));
          }
        } catch (err) {
          console.warn('Virtual classes check error in WsmChat:', err);
        }
      };
      fetchClasses();
    }
  }, [userEmail, userRole, userTurma]);

  // @ Mention states
  const [showMentionPopup, setShowMentionPopup] = useState(false);
  const [mentionQuery, setMentionQuery] = useState('');
  const [activeMentionIndex, setActiveMentionIndex] = useState(0);
  const [selectedExamMention, setSelectedExamMention] = useState<any | null>(null);
  const mentionPopupRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (exams && exams.length > 0) {
      setInternalExams(exams);
    }
  }, [exams]);

  useEffect(() => {
    if (mockExams && mockExams.length > 0) {
      setInternalMockExams(mockExams);
    }
  }, [mockExams]);

  // Fallback load exams from Supabase if not provided
  useEffect(() => {
    if (!exams || exams.length === 0) {
      const fetchExams = async () => {
        try {
          const { data: dbExams } = await supabase
            .from('wsm_exams')
            .select('*')
            .order('exam_date', { ascending: true });
          if (dbExams) {
            setInternalExams(dbExams);
          }
        } catch (err) {
          console.warn('Fallback exams fetch error:', err);
        }
      };
      fetchExams();
    }
  }, [exams]);

  useEffect(() => {
    if (!mockExams || mockExams.length === 0) {
      const fetchMocks = async () => {
        try {
          const { data: dbMocks } = await supabase
            .from('wsm_mock_exams')
            .select('id, title, subject, class_name, deadline, description, teacher_name, teacher_email, created_at')
            .order('created_at', { ascending: false });
          if (dbMocks) {
            const filtered = dbMocks.filter((mock: any) => {
              const { settings } = parseExamSettings(mock.description || '');
              return !settings.is_draft && mock.is_draft !== true && mock.status !== 'draft';
            });
            setInternalMockExams(filtered);
          }
        } catch (err) {
          console.warn('Fallback mock exams fetch error:', err);
        }
      };
      fetchMocks();
    }
  }, [mockExams]);

  // Close mention popup when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        mentionPopupRef.current && 
        !mentionPopupRef.current.contains(e.target as Node) &&
        textareaRef.current &&
        !textareaRef.current.contains(e.target as Node)
      ) {
        setShowMentionPopup(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Compute unified list of pending exams strictly filtered for current user
  const combinedPendingExams = React.useMemo(() => {
    const list: Array<{
      id: string;
      title: string;
      subject: string;
      date?: string;
      content: string;
      type: 'exam' | 'mock';
      typeLabel: string;
    }> = [];

    const cleanEmail = (userEmail || '').toLowerCase().trim();

    // 1. Provas presenciais (internalExams)
    const validExams = (internalExams || []).filter(ex => {
      if (!ex || !ex.title) return false;

      // Exclude drafts
      const { settings } = parseExamSettings(ex.observations || ex.description || '');
      if (settings.is_draft || ex.is_draft === true || ex.status === 'draft') return false;

      if (userRole === 'student') {
        return matchesStudentExam(ex, cleanEmail, userTurma, studentVirtualClassIds);
      } else if (userRole === 'teacher') {
        return (ex.teacher_email || '').toLowerCase().trim() === cleanEmail;
      }
      return true;
    });

    validExams.forEach(ex => {
      list.push({
        id: `exam-${ex.id || ex.title}`,
        title: String(ex.title).trim(),
        subject: ex.subject || ex.materia || 'Geral',
        date: ex.exam_date,
        content: ex.content || ex.description || '',
        type: 'exam',
        typeLabel: 'Prova'
      });
    });

    // 2. Simulados online (internalMockExams)
    const validMocks = (internalMockExams || []).filter(m => {
      if (!m || !m.title) return false;

      // Exclude drafts
      const { settings } = parseExamSettings(m.description || '');
      if (settings.is_draft || m.is_draft === true || m.status === 'draft') return false;

      if (userRole === 'student') {
        return matchesStudentTarget(m.class_name || m.target, cleanEmail, userTurma, studentVirtualClassIds);
      } else if (userRole === 'teacher') {
        return (m.teacher_email || '').toLowerCase().trim() === cleanEmail;
      }
      return true;
    });

    validMocks.forEach(m => {
      list.push({
        id: `mock-${m.id || m.title}`,
        title: String(m.title).trim(),
        subject: m.subject || 'Simulado',
        date: m.deadline,
        content: m.description || m.content || '',
        type: 'mock',
        typeLabel: 'Simulado'
      });
    });

    return list;
  }, [internalExams, internalMockExams, userEmail, userRole, userTurma, studentVirtualClassIds]);

  // All known titles for highlighting in ChatMessageItem
  const allExamTitles = React.useMemo(() => {
    return combinedPendingExams.map(item => item.title).filter(Boolean);
  }, [combinedPendingExams]);

  // Filtered list for @ mention popup
  const filteredMentionExams = React.useMemo(() => {
    const q = (mentionQuery || '').toLowerCase().trim();
    if (!q) return combinedPendingExams;
    return combinedPendingExams.filter(item => 
      item.title.toLowerCase().includes(q) || 
      item.subject.toLowerCase().includes(q)
    );
  }, [combinedPendingExams, mentionQuery]);

  // Handle clicking on empty state cards: sets text and focuses textarea without sending
  const handleCardClick = (predefinedText: string) => {
    setInputText(predefinedText);
    if (textareaRef.current) {
      textareaRef.current.focus();
      const len = predefinedText.length;
      textareaRef.current.setSelectionRange(len, len);
      textareaRef.current.style.height = 'auto';
      const sH = textareaRef.current.scrollHeight;
      textareaRef.current.style.height = `${Math.min(Math.max(sH, 32), 200)}px`;
      textareaRef.current.style.overflowY = sH > 200 ? 'auto' : 'hidden';
    }
  };

  // Handle selecting an exam from the @ mention popup
  const handleSelectExamMention = (item: { title: string; content: string; subject: string; type: string }) => {
    const cursorPos = textareaRef.current?.selectionStart || inputText.length;
    const textBeforeCursor = inputText.slice(0, cursorPos);
    const textAfterCursor = inputText.slice(cursorPos);
    const atIndex = textBeforeCursor.lastIndexOf('@');

    if (atIndex !== -1) {
      const mentionTag = `@${item.title} `;
      const newText = textBeforeCursor.slice(0, atIndex) + mentionTag + textAfterCursor;
      setInputText(newText);
      setSelectedExamMention(item);
      setShowMentionPopup(false);

      setTimeout(() => {
        if (textareaRef.current) {
          textareaRef.current.focus();
          const nextPos = atIndex + mentionTag.length;
          textareaRef.current.setSelectionRange(nextPos, nextPos);
        }
      }, 20);
    }
  };

  // Preload and manage the mascot double-blink cycle:
  // 1. Imagem 1 (Aberta): 3 segundos
  // 2. Imagem 2 (Fechada): 0.2 segundos
  // 3. Imagem 1 (Aberta): 1 segundo
  // 4. Imagem 2 (Fechada): 0.2 segundos
  // 5. Retorna à Imagem 1 e reinicia o loop infinito
  useEffect(() => {
    const preloadOpen = new Image();
    preloadOpen.src = LOGO_OPEN;
    const preloadClosed = new Image();
    preloadClosed.src = LOGO_CLOSED;

    let timer: NodeJS.Timeout;

    const step1OpenLong = () => {
      setIsBlinking(false);
      timer = setTimeout(step2CloseFirst, 3000); // 3s aberta
    };

    const step2CloseFirst = () => {
      setIsBlinking(true);
      timer = setTimeout(step3OpenShort, 200); // 0.2s fechada
    };

    const step3OpenShort = () => {
      setIsBlinking(false);
      timer = setTimeout(step4CloseSecond, 1000); // 1s aberta
    };

    const step4CloseSecond = () => {
      setIsBlinking(true);
      timer = setTimeout(step1OpenLong, 200); // 0.2s fechada -> volta ao início
    };

    step1OpenLong();

    return () => {
      clearTimeout(timer);
    };
  }, []);

  // Sidebar Layout controls
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [sessionSearch, setSessionSearch] = useState('');
  const [pinnedSessionIds, setPinnedSessionIds] = useState<string[]>([]);

  // States & Refs for Custom Form & Voice / Attachments support
  const [attachedFiles, setAttachedFiles] = useState<Array<{ name: string; type: string; data: string; size: number }>>([]);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [isThinkingActive, setIsThinkingActive] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recognitionRef = useRef<any>(null);
  const recordingTimerRef = useRef<number | null>(null);

  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null);
  const [isLoadingSessions, setIsLoadingSessions] = useState(false);

  const chatContainerRef = useRef<HTMLDivElement>(null);
  const activeIntervalRef = useRef<NodeJS.Timeout | null>(null);

  // Lateral Drawer for consulted web sources
  const [drawerSources, setDrawerSources] = useState<WebSource[]>([]);
  const [isSourcesDrawerOpen, setIsSourcesDrawerOpen] = useState(false);
  const [activeSourceUrl, setActiveSourceUrl] = useState<string | undefined>();

  const handleOpenSources = (sources: WebSource[], targetUrl?: string) => {
    setDrawerSources(sources);
    setActiveSourceUrl(targetUrl);
    setIsSourcesDrawerOpen(true);
  };

  // Dynamic layout compensation when the music mini-player is active in background
  const [isMusicMiniPlayerActive, setIsMusicMiniPlayerActive] = useState<boolean>(() => {
    return typeof window !== 'undefined' && Boolean((window as any).__athenas_music_mini_player_active);
  });

  useEffect(() => {
    const handleMusicChange = (e: any) => {
      setIsMusicMiniPlayerActive(Boolean(e.detail?.active));
    };
    window.addEventListener('study-music-mini-player-active', handleMusicChange);

    // Periodic synchronization check to ensure prompt is never covered
    const syncInterval = setInterval(() => {
      const active = typeof window !== 'undefined' && Boolean((window as any).__athenas_music_mini_player_active);
      setIsMusicMiniPlayerActive(prev => prev !== active ? active : prev);
    }, 300);

    return () => {
      window.removeEventListener('study-music-mini-player-active', handleMusicChange);
      clearInterval(syncInterval);
    };
  }, []);

  // Initialize Web Speech and Responsive width adjustments
  useEffect(() => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SpeechRecognition) {
      const rec = new SpeechRecognition();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = 'pt-BR';

      rec.onresult = (event: any) => {
        let interimTranscript = '';
        let finalTranscript = '';

        for (let i = event.resultIndex; i < event.results.length; ++i) {
          if (event.results[i].isFinal) {
            finalTranscript += event.results[i][0].transcript;
          } else {
            interimTranscript += event.results[i][0].transcript;
          }
        }

        if (finalTranscript) {
          setInputText(prev => prev + (prev ? ' ' : '') + finalTranscript);
        }
      };

      rec.onerror = (err: any) => {
        console.error("Speech recognition error:", err);
      };

      recognitionRef.current = rec;
    }

    // Auto collapse sidebar on smaller screens initially
    if (window.innerWidth < 1024) {
      setIsSidebarOpen(false);
    }

    return () => {
      if (activeIntervalRef.current) clearInterval(activeIntervalRef.current);
      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
    };
  }, []);

  // Auto-expand input bar textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = '24px';
      if (inputText.trim()) {
        textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 180)}px`;
      }
    }
  }, [inputText]);

  // Audio Recording helpers
  const startRecordingAudio = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunksRef.current = [];
      const mediaRecorder = new MediaRecorder(stream, { mimeType: 'audio/webm' });
      mediaRecorderRef.current = mediaRecorder;

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      mediaRecorder.onstop = () => {
        const audioBlob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        const reader = new FileReader();
        reader.onloadend = () => {
          const b64Data = reader.result as string;
          const fileName = `Audio_${new Date().toLocaleTimeString().replace(/:/g, '-')}.webm`;
          
          setAttachedFiles(prev => {
            if (prev.length >= 5) {
              alert("Você já atingiu o limite de 5 arquivos.");
              return prev;
            }
            return [
              ...prev,
              {
                name: fileName,
                type: 'audio/webm',
                data: b64Data,
                size: audioBlob.size
              }
            ];
          });
        };
        reader.readAsDataURL(audioBlob);
        stream.getTracks().forEach(track => track.stop());
      };

      mediaRecorder.start();
      setIsRecording(true);
      setRecordingDuration(0);

      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = window.setInterval(() => {
        setRecordingDuration(prev => prev + 1);
      }, 1000);

      if (recognitionRef.current) {
        try {
          recognitionRef.current.start();
        } catch (e) {
          console.warn("Speech recognition start warning:", e);
        }
      }
    } catch (err) {
      console.error("Microphone access err:", err);
      alert("Não foi possível acessar o microfone. Conceda as permissões de gravação.");
    }
  };

  const stopRecordingAudio = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    setIsRecording(false);

    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch (e) {
        console.warn("Speech recognition stop error:", e);
      }
    }
  };

  const cancelRecordingAudio = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.onstop = null;
      mediaRecorderRef.current.stop();
    }
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    setIsRecording(false);

    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch (e) {
        // Safe catch
      }
    }
  };

  const toggleRecording = () => {
    if (isRecording) {
      stopRecordingAudio();
    } else {
      startRecordingAudio();
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return;
    const filesList = Array.from(e.target.files);
    
    if (attachedFiles.length + filesList.length > 5) {
      alert("Você pode anexar no máximo 5 arquivos por mensagem.");
      return;
    }

    const MAX_SIZE = 10 * 1024 * 1024; // 10MB

    filesList.forEach((file) => {
      if (file.size > MAX_SIZE) {
        alert(`O arquivo "${file.name}" excede o limite máximo de 10MB.`);
        return;
      }

      const isText = file.type.startsWith("text/") || 
        file.type.includes("json") || 
        file.type.includes("javascript") || 
        file.type.includes("csv") || 
        /\.(txt|csv|tsv|json|md|log|xml|html|css|js|ts|py|sql)$/i.test(file.name);

      const reader = new FileReader();
      reader.onloadend = () => {
        const b64Data = reader.result as string;

        if (isText) {
          const textReader = new FileReader();
          textReader.onloadend = () => {
            const rawText = textReader.result as string;
            setAttachedFiles(prev => {
              if (prev.length >= 5) return prev;
              return [
                ...prev,
                {
                  name: file.name,
                  type: file.type || 'text/plain',
                  data: b64Data,
                  size: file.size,
                  textContent: rawText
                }
              ];
            });
          };
          textReader.readAsText(file);
        } else {
          setAttachedFiles(prev => {
            if (prev.length >= 5) return prev;
            return [
              ...prev,
              {
                name: file.name,
                type: file.type || 'application/octet-stream',
                data: b64Data,
                size: file.size
              }
            ];
          });
        }
      };
      reader.readAsDataURL(file);
    });

    e.target.value = '';
  };

  const removeAttachedFile = (idx: number) => {
    setAttachedFiles(prev => prev.filter((_, i) => i !== idx));
  };

  // Load conversation messages from selected session
  const loadSessionMessages = async (sessionId: string) => {
    setIsLoading(true);
    setErrorMessage('');
    if (activeIntervalRef.current) {
      clearInterval(activeIntervalRef.current);
      activeIntervalRef.current = null;
    }
    setIsTyping(false);
    
    try {
      const { data, error } = await supabase
        .from('wsm_chat_messages')
        .select('*')
        .eq('session_id', sessionId)
        .order('created_at', { ascending: true });

      if (error) throw error;

      const formatted: ChatMessage[] = (data || []).map(msg => {
        const { cleanText: textNoThinking, thinkingSeconds, reasoning } = extractThinkingTimeFromContent(msg.content || '');
        const { cleanContent, sources } = extractSourcesFromContent(textNoThinking);
        return {
          id: msg.id,
          role: msg.role as 'user' | 'assistant',
          content: cleanContent,
          timestamp: new Date(msg.created_at),
          attachments: msg.attachments || [],
          sources: sources.length > 0 ? sources : undefined,
          thinkingTimeSeconds: thinkingSeconds,
          reasoning: reasoning
        };
      });

      setMessages(formatted);
      setCurrentSessionId(sessionId);
    } catch (err: any) {
      console.error("Error loading messages:", err);
      setErrorMessage("Erro ao carregar o histórico de mensagens.");
    } finally {
      setIsLoading(false);
    }
  };

  const startNewSession = () => {
    if (activeIntervalRef.current) {
      clearInterval(activeIntervalRef.current);
      activeIntervalRef.current = null;
    }
    setMessages([]);
    setCurrentSessionId(null);
    setErrorMessage('');
    setIsLoading(false);
    setIsTyping(false);
  };

  const deleteSession = async (sessionId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (confirm("Deseja realmente apagar esta conversa permanentemente?")) {
      try {
        const { error } = await supabase
          .from('wsm_chat_sessions')
          .delete()
          .eq('id', sessionId);

        if (error) throw error;

        setSessions(prev => prev.filter(s => s.id !== sessionId));
        if (currentSessionId === sessionId) {
          startNewSession();
        }
      } catch (err) {
        console.error("Error deleting session:", err);
      }
    }
  };

  // Pin / Unpin a session visually
  const togglePinSession = (sessionId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setPinnedSessionIds(prev => 
      prev.includes(sessionId) 
        ? prev.filter(id => id !== sessionId) 
        : [sessionId, ...prev]
    );
  };

  // Load sessions from Supabase on start
  useEffect(() => {
    const initSessions = async () => {
      if (userEmail) {
        setIsLoadingSessions(true);
        try {
          const cleanEmail = userEmail.toLowerCase().trim();
          const { data, error } = await supabase
            .from('wsm_chat_sessions')
            .select('*')
            .ilike('user_email', cleanEmail)
            .order('created_at', { ascending: false });

          if (error) throw error;
          setSessions(data || []);
          setMessages([]);
          setCurrentSessionId(null);
        } catch (err) {
          console.error("Error initializing sessions:", err);
        } finally {
          setIsLoadingSessions(false);
        }
      }
    };
    initSessions();
  }, [userEmail]);

  useEffect(() => {
    startNewSession();
  }, [studyExamTheme]);

  useEffect(() => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTo({
        top: chatContainerRef.current.scrollHeight,
        behavior: 'smooth'
      });
    }
  }, [messages, isLoading, isTyping]);

  const handleAnimationComplete = React.useCallback((msgId: string) => {
    setMessages(prev => prev.map(m => (m.id === msgId && m.shouldAnimate) ? { ...m, shouldAnimate: false } : m));
  }, []);

  const handleAnimationTick = React.useCallback(() => {
    const el = chatContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom < 260) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }
  }, []);

  useEffect(() => {
    let isMounted = true;
    const cleanAssistiveMml = () => {
      if (chatContainerRef.current) {
        chatContainerRef.current.querySelectorAll('mjx-assistive-mml').forEach((el) => el.remove());
      }
    };

    const triggerMathJax = () => {
      if (!isMounted) return;
      cleanAssistiveMml();
      if (window.MathJax && typeof window.MathJax.typesetPromise === 'function') {
        const target = chatContainerRef.current ? [chatContainerRef.current] : undefined;
        try {
          if (typeof window.MathJax.typesetClear === 'function' && target) {
            window.MathJax.typesetClear(target);
          }
          window.MathJax.typesetPromise(target)
            .then(() => {
              if (isMounted) cleanAssistiveMml();
            })
            .catch((err: any) => {
              console.warn("MathJax formatting error:", err);
            });
        } catch (e) {
          console.warn("MathJax execution error:", e);
        }
      }
    };

    triggerMathJax();
    const timeoutId = setTimeout(triggerMathJax, 150);
    return () => {
      isMounted = false;
      clearTimeout(timeoutId);
    };
  }, [messages, isLoading]);

  const handleSendMessage = async (textToSend?: string) => {
    const rawText = textToSend || inputText;
    if ((!rawText.trim() && attachedFiles.length === 0) || isLoading || isTyping) return;

    // Detect if an exam was selected or mentioned
    let currentMention = selectedExamMention;
    if (!currentMention && rawText && rawText.includes('@')) {
      currentMention = combinedPendingExams.find(ex => {
        const title = ex.title.toLowerCase();
        return rawText.toLowerCase().includes(`@${title}`) || rawText.toLowerCase().includes(title);
      }) || null;
    }

    let effectiveExamTheme = studyExamTheme;
    let effectiveExamContent = studyExamContent;
    if (currentMention) {
      effectiveExamTheme = currentMention.title;
      effectiveExamContent = currentMention.content || currentMention.description || currentMention.subject;
    }

    setSelectedExamMention(null);
    setShowMentionPopup(false);

    if (activeIntervalRef.current) {
      clearInterval(activeIntervalRef.current);
      activeIntervalRef.current = null;
    }

    const currentFiles = [...attachedFiles];

    const userMessage: ChatMessage = {
      id: `msg-${Date.now()}`,
      role: 'user',
      content: rawText,
      timestamp: new Date(),
      attachments: currentFiles
    };

    setMessages(prev => [...prev, userMessage]);
    setInputText('');
    if (textareaRef.current) {
      textareaRef.current.style.height = '32px';
      textareaRef.current.style.overflowY = 'hidden';
    }
    setAttachedFiles([]);
    setIsLoading(true);
    setErrorMessage('');

    // Fast client-side safety guardrail for dangerous questions (explosives, weapons, poisons, self-harm)
    const safetyViolationMsg = checkFastSafetyViolation(rawText);
    if (safetyViolationMsg) {
      setTimeout(async () => {
        let sessionId = currentSessionId;
        if (!sessionId) {
          try {
            let title = effectiveExamTheme ? `Estudos: ${effectiveExamTheme}` : rawText.trim();
            if (title.length > 25) title = title.substring(0, 25) + "...";
            const { data: newSess } = await supabase
              .from('wsm_chat_sessions')
              .insert([{ user_email: (userEmail || '').toLowerCase().trim(), title }])
              .select()
              .single();
            if (newSess) {
              sessionId = newSess.id;
              setCurrentSessionId(sessionId);
              setSessions(prev => [newSess, ...prev]);
            }
          } catch (e) {
            console.warn("Error creating session for safety message:", e);
          }
        }

        if (sessionId) {
          try {
            await supabase.from('wsm_chat_messages').insert([
              {
                session_id: sessionId,
                role: 'user',
                content: rawText,
                attachments: currentFiles
              },
              {
                session_id: sessionId,
                role: 'assistant',
                content: safetyViolationMsg
              }
            ]);
          } catch (e) {
            console.warn("Error saving safety messages to supabase:", e);
          }
        }

        setIsLoading(false);
        setIsTyping(false);

        const botResponse: ChatMessage = {
          id: `msg-${Date.now() + 1}`,
          role: 'assistant',
          content: safetyViolationMsg,
          timestamp: new Date(),
          shouldAnimate: true
        };

        setMessages(prev => [...prev, botResponse]);
      }, 350);

      return;
    }

    const assistantMsgId = `msg-${Date.now() + 1}`;

    try {
      let sessionId = currentSessionId;
      if (!sessionId) {
        let title = effectiveExamTheme ? `Estudos: ${effectiveExamTheme}` : rawText.trim();
        if (!effectiveExamTheme && !title && currentFiles.length > 0) {
          title = `Anexos: ${currentFiles.map(f => f.name).join(', ')}`;
        }
        if (title.length > 25) {
          title = title.substring(0, 25) + "...";
        }
        const { data: newSess, error: sessErr } = await supabase
          .from('wsm_chat_sessions')
          .insert([{ user_email: (userEmail || '').toLowerCase().trim(), title }])
          .select()
          .single();

        if (sessErr) throw sessErr;

        if (newSess) {
          sessionId = newSess.id;
          setCurrentSessionId(sessionId);
          setSessions(prev => [newSess, ...prev]);
        }
      }

      const contentToSave = rawText;

      if (sessionId) {
        await supabase.from('wsm_chat_messages').insert([{
          session_id: sessionId,
          role: 'user',
          content: contentToSave,
          attachments: currentFiles
        }]);
      }

      const conversationalHistory = messages.map(msg => ({
        role: msg.role === 'user' ? 'user' : 'model',
        text: msg.content,
        attachments: msg.attachments
      }));

      const assistantStartTime = Date.now();

      // Immediately add the real-time assistant placeholder with isGenerating = true
      const initialAssistantMessage: ChatMessage = {
        id: assistantMsgId,
        role: 'assistant',
        content: '',
        isGenerating: true,
        timestamp: new Date(),
        startTime: assistantStartTime
      };
      setMessages(prev => [...prev, initialAssistantMessage]);
      setIsLoading(true);
      setIsTyping(true);

      const fetchController = new AbortController();
      const fetchTimeoutId = setTimeout(() => fetchController.abort(), 90000);

      // Obter dia, dia da semana, mês, ano e hora local do sistema do usuário
      const now = new Date();
      const rawWeekday = now.toLocaleDateString('pt-BR', { weekday: 'long' });
      const rawMonth = now.toLocaleDateString('pt-BR', { month: 'long' });
      const clientDateTime = {
        day: now.getDate(),
        weekday: rawWeekday.charAt(0).toUpperCase() + rawWeekday.slice(1),
        month: rawMonth.charAt(0).toUpperCase() + rawMonth.slice(1),
        monthNumber: now.getMonth() + 1,
        year: now.getFullYear(),
        time: now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo',
        formattedDate: now.toLocaleDateString('pt-BR'),
        fullFormatted: `${rawWeekday.charAt(0).toUpperCase() + rawWeekday.slice(1)}, ${now.getDate()} de ${rawMonth} de ${now.getFullYear()} às ${now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
      };

      let res: Response;
      try {
        res = await fetch("/api/gemini/chat", {
          method: "POST",
          signal: fetchController.signal,
          headers: {
            "Content-Type": "application/json",
            "Accept": "text/event-stream, application/json"
          },
          body: JSON.stringify({
            message: rawText || "Análise de arquivos anexados.",
            history: conversationalHistory,
            attachments: currentFiles,
            studyExamTheme: effectiveExamTheme,
            studyExamContent: effectiveExamContent,
            userRole,
            reasoningActive: isThinkingActive,
            clientDateTime
          })
        });
      } finally {
        clearTimeout(fetchTimeoutId);
      }

      if (!res.ok) {
        let errorMsg = "Não foi possível obter resposta do Athenas.";
        try {
          const errData = await res.json();
          if (errData && errData.error) {
            errorMsg = typeof errData.error === 'string' ? errData.error : JSON.stringify(errData.error);
          } else if (errData && errData.message) {
            errorMsg = errData.message;
          }
        } catch {
          try {
            const rawText = await res.text();
            if (rawText && rawText.length < 300) errorMsg = rawText;
          } catch {}
        }

        const is503 = res.status === 503 || 
          errorMsg.includes("503") || 
          errorMsg.includes("UNAVAILABLE") || 
          errorMsg.includes("high demand") || 
          errorMsg.includes("Spikes in demand") ||
          errorMsg.includes("429");

        if (is503) {
          // Silently wait 5s and retry without alerting the user
          setMessages(prev => prev.map(m => m.id === assistantMsgId ? {
            ...m,
            isDelayed: true
          } : m));
          await new Promise(r => setTimeout(r, 5000));
          return handleSendMessage(rawText);
        }

        if (res.status === 500 || errorMsg.includes("500") || errorMsg.includes("server error")) {
          throw new Error("Instabilidade temporária na comunicação com a IA. Se estiver na Vercel, certifique-se de que a variável GEMINI_API_KEY ou ELE_KEY está configurada no painel de Environment Variables.");
        }

        throw new Error(errorMsg);
      }

      const contentType = res.headers.get("content-type") || "";
      let finalFullText = "";
      let finalReasoning = "";
      let finalSources: WebSource[] = [];
      const searchStepsState: Array<{ thought: string; count?: number; isSearching: boolean }> = [];

      const buildLiveContent = (steps: typeof searchStepsState, suffix: string = '') => {
        const blocks: string[] = [];
        for (const s of steps) {
          if (s.thought) {
            blocks.push(s.thought.trim());
          }
          if (s.isSearching) {
            blocks.push(`[[PESQUISANDO]]`);
          } else {
            blocks.push(`[[PESQUISOU:${s.count || 10}]]`);
          }
        }
        if (suffix && suffix.trim()) {
          blocks.push(suffix.trim());
        }
        return blocks.join('\n\n');
      };

      if (contentType.includes("text/event-stream") && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let buffer = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) continue;
            const jsonStr = trimmed.replace(/^data:\s*/, "");
            if (!jsonStr) continue;

            try {
              const eventData = JSON.parse(jsonStr);

              if (eventData.type === "status_delayed" || eventData.status === "high_demand" || eventData.type === "high_demand") {
                // Temporary high demand on Google Gemini: silently show delayed status
                setMessages(prev => prev.map(m => m.id === assistantMsgId ? {
                  ...m,
                  isDelayed: true
                } : m));
              } else if (eventData.type === "step_start") {
                // A search step began: show paragraph + "Pesquisando na web" badge
                const stepIdx = eventData.stepIndex ?? searchStepsState.length;
                searchStepsState[stepIdx] = {
                  thought: eventData.thought || "",
                  isSearching: true
                };
                const liveText = buildLiveContent(searchStepsState);
                setMessages(prev => prev.map(m => m.id === assistantMsgId ? {
                  ...m,
                  content: liveText,
                  isGenerating: true
                } : m));
              } else if (eventData.type === "step_done") {
                // Search step finished: replace badge with "Pesquisou em N sites"
                const stepIdx = eventData.stepIndex ?? (searchStepsState.length - 1);
                if (searchStepsState[stepIdx]) {
                  searchStepsState[stepIdx] = {
                    thought: eventData.thought || searchStepsState[stepIdx].thought || "",
                    count: eventData.resultsCount || 10,
                    isSearching: false
                  };
                } else {
                  searchStepsState.push({
                    thought: eventData.thought || "",
                    count: eventData.resultsCount || 10,
                    isSearching: false
                  });
                }
                if (eventData.sources && Array.isArray(eventData.sources)) {
                  finalSources = eventData.sources;
                }
                const liveText = buildLiveContent(searchStepsState);
                setMessages(prev => prev.map(m => m.id === assistantMsgId ? {
                  ...m,
                  content: liveText,
                  sources: finalSources.length > 0 ? finalSources : undefined,
                  isGenerating: true
                } : m));
              } else if (eventData.type === "final") {
                finalFullText = eventData.text || "";
                const cleanContent = eventData.cleanContent || eventData.text || "";
                const eventReasoning = eventData.reasoning || "";
                finalReasoning = eventReasoning;
                finalSources = (eventData.sources && Array.isArray(eventData.sources) && eventData.sources.length > 0)
                  ? eventData.sources
                  : finalSources;

                const durationSec = Math.max(0.1, Number(((Date.now() - assistantStartTime) / 1000).toFixed(1)));

                setMessages(prev => prev.map(m => m.id === assistantMsgId ? {
                  ...m,
                  content: cleanContent,
                  reasoning: eventReasoning,
                  sources: finalSources.length > 0 ? finalSources : undefined,
                  isGenerating: false,
                  isDelayed: false,
                  thinkingTimeSeconds: durationSec,
                  shouldAnimate: true
                } : m));
              } else if (eventData.type === "error") {
                const errStr = String(eventData.error || "");
                if (
                  errStr.includes("503") || 
                  errStr.includes("UNAVAILABLE") || 
                  errStr.includes("high demand") || 
                  errStr.includes("Spikes in demand") || 
                  errStr.includes("429")
                ) {
                  // Silently mark as delayed without throwing raw error
                  setMessages(prev => prev.map(m => m.id === assistantMsgId ? {
                    ...m,
                    isDelayed: true
                  } : m));
                } else {
                  throw new Error(eventData.error || "Erro ao gerar resposta com a IA.");
                }
              }
            } catch (e: any) {
              if (e?.message && !e.message.includes("JSON")) {
                throw e;
              }
            }
          }
        }
      } else {
        // Fallback for regular JSON responses
        const data = await res.json();
        const rawTextFromRes = data.text || "Sem resposta no momento.";
        
        // Extract reasoning first from rawTextFromRes
        const { cleanText, thinkingSeconds, reasoning: fallbackReasoning } = extractThinkingTimeFromContent(rawTextFromRes);
        
        finalFullText = cleanText;
        finalReasoning = fallbackReasoning || data.reasoning || "";
        const { cleanContent, sources: parsedSources } = extractSourcesFromContent(finalFullText);
        finalSources = (data.sources && Array.isArray(data.sources) && data.sources.length > 0)
          ? data.sources
          : parsedSources;

        const durationSec = thinkingSeconds || Math.max(0.1, Number(((Date.now() - assistantStartTime) / 1000).toFixed(1)));

        setMessages(prev => prev.map(m => m.id === assistantMsgId ? {
          ...m,
          content: cleanContent,
          reasoning: finalReasoning,
          sources: finalSources.length > 0 ? finalSources : undefined,
          isGenerating: false,
          thinkingTimeSeconds: durationSec,
          shouldAnimate: true
        } : m));
      }

      if (sessionId && finalFullText) {
        const durationSec = Math.max(0.1, Number(((Date.now() - assistantStartTime) / 1000).toFixed(1)));
        
        let contentWithThinking = finalFullText;
        if (finalReasoning) {
          contentWithThinking += `\n\n[[REASONING_CONTENT:${finalReasoning}]]`;
        }
        contentWithThinking += `\n\n[[THINKING_TIME:${durationSec}]]`;

        await supabase.from('wsm_chat_messages').insert([{
          session_id: sessionId,
          role: 'assistant',
          content: contentWithThinking
        }]);
      }

      setIsLoading(false);
      setIsTyping(false);

    } catch (err: any) {
      console.error(err);
      const errMsg = String(err?.message || err || "");
      const is503 = 
        errMsg.includes("503") || 
        errMsg.includes("UNAVAILABLE") || 
        errMsg.includes("high demand") || 
        errMsg.includes("Spikes in demand") ||
        errMsg.includes("429");

      if (is503) {
        setMessages(prev => prev.map(m => m.id === assistantMsgId ? {
          ...m,
          isDelayed: true
        } : m));
        await new Promise(r => setTimeout(r, 5000));
        return handleSendMessage(rawText);
      }

      setErrorMessage(errMsg || "Erro ao conectar com o Athenas AI.");
      // If the message was left completely empty, clean it up
      setMessages(prev => prev.filter(m => !(m.id === assistantMsgId && !m.content)));
      setIsLoading(false);
      setIsTyping(false);
    }
  };

  const clearChat = async () => {
    if (confirm("Excluir todas as mensagens deste chat atual?")) {
      if (activeIntervalRef.current) {
        clearInterval(activeIntervalRef.current);
        activeIntervalRef.current = null;
      }
      
      if (currentSessionId) {
        try {
          const { error } = await supabase
            .from('wsm_chat_messages')
            .delete()
            .eq('session_id', currentSessionId);

          if (error) throw error;
        } catch (err) {
          console.error("Error clearing session messages:", err);
        }
      }
      
      setMessages([]);
      setErrorMessage('');
      setIsLoading(false);
      setIsTyping(false);
    }
  };

  const promptChips = userRole === 'teacher' 
    ? [
        { label: "Elaborar Simulado", text: "Elabore um simulado com 3 questões sobre princípios SOLID em Engenharia de Software." },
        { label: "Feedback Construtivo", text: "Como posso fornecer um feedback pedagógico e construtivo de alto nível sobre a entrega de um trabalho prático?" },
        { label: "Sugestões de Atividades", text: "Me dê ideias de projetos e atividades práticas inovadoras para os alunos desenvolverem em equipe." }
      ]
    : [
        { label: "Fórmula da Fotossíntese", text: "Qual a equação química e biológica da fotossíntese com reagentes, produtos e catalisadores em notação científica limpa?" },
        { label: "Princípios de Software", text: "Explique de forma visual o princípio Open/Closed (OCP) do SOLID com exemplos práticos." },
        { label: "Dicas de Estudo", text: "Estou me preparando para a prova de Engenharia de Software. Como posso organizar meus estudos de forma eficiente?" },
        { label: "Microsserviços", text: "Qual a diferença real e vantagens entre uma arquitetura Monolítica e uma em Microsserviços?" }
      ];

  // Filters sessions based on search
  const filteredSessions = sessions.filter(s => 
    s.title.toLowerCase().includes(sessionSearch.toLowerCase())
  );

  const pinnedSessions = filteredSessions.filter(s => pinnedSessionIds.includes(s.id));
  const recentSessions = filteredSessions.filter(s => !pinnedSessionIds.includes(s.id));

  return (
    <div className="flex flex-1 min-h-0 h-full w-full bg-neutral-950 border border-neutral-900 rounded-3xl overflow-hidden backdrop-blur-md relative font-sans text-neutral-200">
      
      {/* 1. COLLAPSIBLE LEFT SIDEBAR */}
      <AnimatePresence initial={false}>
        {isSidebarOpen && (
          <motion.div
            initial={{ width: 0, opacity: 0 }}
            animate={{ width: 260, opacity: 1 }}
            exit={{ width: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: "easeInOut" }}
            className="h-full bg-neutral-950/95 border-r border-neutral-900 flex flex-col justify-between shrink-0 overflow-hidden relative z-30"
          >
            {/* Sidebar Top Header & New Chat button */}
            <div className="p-3.5 space-y-3 shrink-0">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-neutral-400 tracking-widest font-mono uppercase flex items-center gap-1.5">
                  <Bot className="w-4 h-4 text-emerald-400" />
                  Athenas AI
                </span>
                <button
                  onClick={() => setIsSidebarOpen(false)}
                  title="Fechar painel lateral"
                  className="p-1.5 hover:bg-neutral-900 text-neutral-500 hover:text-white rounded-lg transition-colors cursor-pointer"
                >
                  <PanelLeftClose className="w-4 h-4" />
                </button>
              </div>

              <button
                onClick={startNewSession}
                className="w-full flex items-center justify-between px-3.5 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-neutral-950 font-bold rounded-xl text-xs transition-all shadow-lg shadow-emerald-500/5 select-none cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                  Novo Chat
                </span>
                <Sparkles className="w-3.5 h-3.5 animate-pulse" />
              </button>

              {/* Session Search bar */}
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-neutral-500" />
                <input
                  type="text"
                  placeholder="Buscar conversas..."
                  value={sessionSearch}
                  onChange={(e) => setSessionSearch(e.target.value)}
                  className="w-full bg-neutral-900/60 border border-neutral-900 focus:border-neutral-800 text-[11px] text-neutral-300 placeholder-neutral-600 pl-8 pr-3 py-2 rounded-xl outline-none"
                />
              </div>
            </div>

            {/* Scrollable list of chats */}
            <div className="flex-1 overflow-y-auto px-2 space-y-4 scrollbar-thin scrollbar-thumb-neutral-900">
              
              {/* Pinned Section */}
              {pinnedSessions.length > 0 && (
                <div className="space-y-1">
                  <span className="px-2 text-[9px] font-bold text-neutral-600 tracking-wider uppercase font-mono">Fixadas</span>
                  {pinnedSessions.map(sess => (
                    <div
                      key={sess.id}
                      onClick={() => loadSessionMessages(sess.id)}
                      className={`group relative p-2.5 rounded-xl border flex items-center justify-between gap-2 cursor-pointer transition-all ${
                        currentSessionId === sess.id
                          ? 'bg-emerald-950/20 border-emerald-500/20 text-emerald-400'
                          : 'bg-transparent border-transparent hover:bg-neutral-900/60 text-neutral-400 hover:text-neutral-200'
                      }`}
                    >
                      <div className="flex items-center gap-2 truncate flex-1 min-w-0">
                        <MessageSquare className="w-3.5 h-3.5 text-emerald-500/40 group-hover:text-emerald-400 shrink-0" />
                        <span className="text-xs truncate font-medium">{sess.title}</span>
                      </div>
                      <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button
                          onClick={(e) => togglePinSession(sess.id, e)}
                          className="p-1 hover:text-emerald-400 text-neutral-500"
                          title="Desafixar conversa"
                        >
                          <Pin className="w-3 h-3 fill-emerald-400 text-emerald-400" />
                        </button>
                        <button
                          onClick={(e) => deleteSession(sess.id, e)}
                          className="p-1 hover:text-red-400 text-neutral-500"
                          title="Excluir"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Recents Section */}
              <div className="space-y-1">
                <span className="px-2 text-[9px] font-bold text-neutral-600 tracking-wider uppercase font-mono">Recentes</span>
                {isLoadingSessions ? (
                  <div className="flex flex-col items-center justify-center py-8 text-neutral-600 gap-2">
                    <Loader2 className="w-4 h-4 animate-spin text-emerald-400/80" />
                    <span className="text-[10px] font-mono">Buscando...</span>
                  </div>
                ) : recentSessions.length === 0 ? (
                  <div className="text-center py-8 text-neutral-600 text-[11px] px-3">
                    Nenhum chat salvo.
                  </div>
                ) : (
                  recentSessions.map(sess => (
                    <div
                      key={sess.id}
                      onClick={() => loadSessionMessages(sess.id)}
                      className={`group relative p-2.5 rounded-xl border flex items-center justify-between gap-2 cursor-pointer transition-all ${
                        currentSessionId === sess.id
                          ? 'bg-emerald-950/25 border-emerald-500/20 text-emerald-400'
                          : 'bg-transparent border-transparent hover:bg-neutral-900/40 text-neutral-400 hover:text-neutral-200'
                      }`}
                    >
                      <div className="flex items-center gap-2 truncate flex-1 min-w-0">
                        <MessageSquare className="w-3.5 h-3.5 text-neutral-700 group-hover:text-emerald-500/50 shrink-0" />
                        <span className="text-xs truncate font-medium">{sess.title}</span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button
                          onClick={(e) => togglePinSession(sess.id, e)}
                          className="p-1 hover:text-emerald-400 text-neutral-500"
                          title="Fixar conversa"
                        >
                          <Pin className="w-3 h-3" />
                        </button>
                        <button
                          onClick={(e) => deleteSession(sess.id, e)}
                          className="p-1 hover:text-red-400 text-neutral-500"
                          title="Excluir"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Sidebar Bottom Footer Profile details */}
            <div className="p-3 bg-neutral-900/35 border-t border-neutral-900 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-neutral-900 border border-neutral-800 flex items-center justify-center text-emerald-400 font-bold text-xs select-none">
                  {userEmail?.charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-bold text-neutral-200 truncate">{userEmail}</p>
                  <p className="text-[9px] font-mono text-neutral-500 uppercase tracking-widest">
                    {userRole === 'teacher' ? 'PROFESSOR' : 'ESTUDANTE'}
                  </p>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 2. MAIN CHAT AREA */}
      <div className="flex-1 flex flex-col h-full bg-[#090b0a] overflow-hidden relative">
        
        {/* Chat top header navbar */}
        <div className="px-4 md:px-6 py-3 border-b border-neutral-900/80 bg-neutral-950 flex items-center justify-between z-20 shrink-0">
          <div className="flex items-center gap-3">
            {/* Open sidebar button if closed */}
            {!isSidebarOpen && (
              <button
                onClick={() => setIsSidebarOpen(true)}
                title="Abrir painel lateral"
                className="p-1.5 bg-neutral-900 hover:bg-neutral-850 text-neutral-400 hover:text-white rounded-lg transition-colors cursor-pointer mr-1"
              >
                <PanelLeft className="w-4 h-4" />
              </button>
            )}

            <div className="flex items-center gap-2 md:gap-3 flex-wrap">
              <span className="text-sm font-extrabold text-neutral-100 font-display flex items-center gap-1.5">
                Omnix 2.0 Turbo
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {currentSessionId && (
              <button
                onClick={clearChat}
                title="Limpar mensagens deste chat"
                className="p-1.5 hover:bg-neutral-900 text-neutral-500 hover:text-red-400 rounded-lg transition-colors cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Special Exam Study Banner */}
        {studyExamTheme && (
          <div className="bg-emerald-950/20 border-b border-emerald-900/30 px-6 py-2.5 flex items-center justify-between text-xs animate-fadeIn shrink-0">
            <div className="flex items-center gap-2.5 min-w-0 pr-2">
              <Sparkles className="w-4 h-4 text-emerald-400 animate-pulse shrink-0" />
              <div className="min-w-0">
                <p className="font-extrabold text-emerald-300 text-[11px] uppercase tracking-wider font-mono">Modo de Estudos Ativo (Escopo Delimitado)</p>
                <p className="text-neutral-300 text-xs truncate">
                  Focado no tema: <strong className="text-white font-semibold">{studyExamTheme}</strong>
                </p>
                {studyExamContent && (
                  <p className="text-[11px] text-neutral-400 truncate max-w-xl">
                    <span className="text-neutral-500 font-medium">Conteúdo delimitado:</span> {studyExamContent}
                  </p>
                )}
              </div>
            </div>
            <button
              onClick={onClearStudyTheme}
              className="px-3 py-1 bg-neutral-900 hover:bg-neutral-800 text-neutral-300 border border-neutral-800 rounded-lg text-[10px] font-bold transition-all cursor-pointer shrink-0"
            >
              Sair do modo estudos
            </button>
          </div>
        )}

        {/* Messages feed display */}
        <div 
          ref={chatContainerRef}
          className={`flex-1 ${messages.length === 0 ? 'overflow-hidden' : 'overflow-y-auto'} bg-transparent scrollbar-thin scrollbar-thumb-neutral-900`}
        >
          {messages.length === 0 ? (
            /* EMPTY STATE: Welcoming mascot screen */
            <div className="flex flex-col items-center justify-center h-full py-4 px-4 sm:px-6 max-w-2xl mx-auto w-full text-center animate-fadeIn space-y-4 select-none overflow-y-auto">
              <div className="space-y-4">
                <div className="w-24 h-24 flex items-center justify-center mx-auto">
                  <img
                    src={isBlinking ? LOGO_CLOSED : LOGO_OPEN}
                    alt="Athenas"
                    referrerPolicy="no-referrer"
                    className="w-24 h-24 object-contain select-none drop-shadow-[0_0_15px_rgba(30,185,150,0.25)] transition-all duration-75"
                  />
                </div>
                <div className="w-full">
                  <h3 className="text-xl font-black text-neutral-100 font-display">Como posso ajudar hoje?</h3>

                  {/* 3 Action Button Cards */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 w-full max-w-2xl mt-5 text-left items-stretch">
                    <button
                      type="button"
                      onClick={() => handleCardClick("Crie um simulado pra mim sobre ")}
                      className="p-3.5 sm:p-4 rounded-xl bg-neutral-900/80 hover:bg-neutral-800/90 border border-neutral-800 hover:border-emerald-500/40 text-left transition-all duration-200 group cursor-pointer flex flex-col justify-start items-start shadow-xs hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 w-full"
                    >
                      <div className="w-8 h-8 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400 group-hover:bg-emerald-500/20 group-hover:scale-105 transition-all mb-3 shrink-0">
                        <Sparkles className="w-4 h-4" />
                      </div>
                      <h4 className="text-xs sm:text-sm font-bold text-neutral-100 group-hover:text-emerald-300 transition-colors">
                        Crie Simulados
                      </h4>
                      <p className="text-[11px] text-neutral-400 mt-1.5 leading-relaxed">
                        Peça pra IA criar simulados interativos para testar seus conhecimentos
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleCardClick("Quero aprender sobre: ")}
                      className="p-3.5 sm:p-4 rounded-xl bg-neutral-900/80 hover:bg-neutral-800/90 border border-neutral-800 hover:border-emerald-500/40 text-left transition-all duration-200 group cursor-pointer flex flex-col justify-start items-start shadow-xs hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 w-full"
                    >
                      <div className="w-8 h-8 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400 group-hover:bg-emerald-500/20 group-hover:scale-105 transition-all mb-3 shrink-0">
                        <BookOpen className="w-4 h-4" />
                      </div>
                      <h4 className="text-xs sm:text-sm font-bold text-neutral-100 group-hover:text-emerald-300 transition-colors">
                        Aprenda Conteúdo
                      </h4>
                      <p className="text-[11px] text-neutral-400 mt-1.5 leading-relaxed">
                        Aprenda um conteúdo de formas diferentes com o Athenas AI
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleCardClick("Quero estudar para prova. A Matéria é ")}
                      className="p-3.5 sm:p-4 rounded-xl bg-neutral-900/80 hover:bg-neutral-800/90 border border-neutral-800 hover:border-emerald-500/40 text-left transition-all duration-200 group cursor-pointer flex flex-col justify-start items-start shadow-xs hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 w-full"
                    >
                      <div className="w-8 h-8 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400 group-hover:bg-emerald-500/20 group-hover:scale-105 transition-all mb-3 shrink-0">
                        <GraduationCap className="w-4 h-4" />
                      </div>
                      <h4 className="text-xs sm:text-sm font-bold text-neutral-100 group-hover:text-emerald-300 transition-colors">
                        Revise para prova
                      </h4>
                      <p className="text-[11px] text-neutral-400 mt-1.5 leading-relaxed">
                        Revise e estude para provas
                      </p>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* MESSAGES LIST */
            <div className="flex flex-col space-y-4 py-4 pb-12">
              {messages.map((msg) => (
                <ChatMessageItem 
                  key={msg.id} 
                  msg={msg} 
                  onOpenSources={handleOpenSources}
                  onStartQuiz={(quiz) => setActiveQuiz(quiz)}
                  onAnimationComplete={handleAnimationComplete}
                  onAnimationTick={handleAnimationTick}
                  isBlinking={isBlinking}
                  knownExamTitles={allExamTitles}
                />
              ))}

              {/* Typing indicator */}
              {isLoading && !messages.some(m => m.isGenerating) && (
                <div className="w-full py-2 px-4 flex justify-center">
                  <div className="w-full max-w-3xl flex flex-col items-start gap-2">
                    <div className="flex items-center gap-2">
                      <div className="w-6 h-6 flex items-center justify-center shrink-0 overflow-hidden">
                        <img
                          src={isBlinking ? LOGO_CLOSED : LOGO_OPEN}
                          alt="Athenas"
                          referrerPolicy="no-referrer"
                          className="w-7 h-7 max-w-none object-contain select-none transition-all duration-75"
                        />
                      </div>
                      <span className="text-[11px] font-bold tracking-wide uppercase text-neutral-400 font-mono">Athenas AI</span>
                    </div>
                    <GeneratingIndicator />
                  </div>
                </div>
              )}

              {errorMessage && (
                <div className="w-full py-2 px-4 flex justify-center">
                  <div className="w-full max-w-3xl">
                    <div className="p-3 bg-red-950/20 border border-red-500/25 text-red-400 text-xs rounded-xl flex items-center gap-2 animate-fadeIn">
                      <HelpCircle className="w-4.5 h-4.5 shrink-0" />
                      <span>{errorMessage}</span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 3. INPUT PROMPT FORM AND ACTIONS */}
        <div 
          id="wsm-chat-input-container"
          className={`p-4 ${
            messages.length === 0 ? 'pb-6' : 'pb-2 sm:pb-3'
          } bg-gradient-to-t from-neutral-950 to-transparent border-t border-neutral-900/60 flex flex-col items-center shrink-0 relative z-50 transition-all duration-300 ease-out`}
        >
          
          <input
            type="file"
            ref={fileInputRef}
            multiple
            accept="image/*,application/pdf,text/plain,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="hidden"
            onChange={handleFileChange}
          />

          {/* Centered chat wrapper */}
          <div className="w-full max-w-3xl space-y-2 relative z-50 transition-all duration-300">
            
            {/* Floating @ Mention Popover */}
            <AnimatePresence>
              {showMentionPopup && (
                <motion.div
                  ref={mentionPopupRef}
                  initial={{ opacity: 0, y: 10, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 8, scale: 0.98 }}
                  transition={{ duration: 0.15, ease: "easeOut" }}
                  className="absolute bottom-full left-0 mb-3 w-full max-w-xl bg-[#141414]/98 border border-neutral-800/90 rounded-2xl shadow-2xl backdrop-blur-xl z-50 overflow-hidden text-left"
                >
                  {/* Header */}
                  <div className="px-4 py-2.5 bg-neutral-900/60 border-b border-neutral-800/80 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="w-5 h-5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center font-bold text-xs">
                        @
                      </span>
                      <span className="text-xs font-semibold text-neutral-200">
                        Provas e Simulados da sua Turma
                      </span>
                    </div>
                    <span className="text-[10px] text-neutral-500 font-mono hidden sm:inline">
                      Navegue com ↑ ↓ e pressione Enter
                    </span>
                  </div>

                  {/* List of pending exams */}
                  <div className="max-h-64 overflow-y-auto p-1.5 space-y-1 scrollbar-thin scrollbar-thumb-neutral-800">
                    {filteredMentionExams.length > 0 ? (
                      filteredMentionExams.map((item, idx) => {
                        const isSelected = idx === activeMentionIndex;
                        const dateInfo = item.date ? formatExamDateDisplay(item.date) : null;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => handleSelectExamMention(item)}
                            onMouseEnter={() => setActiveMentionIndex(idx)}
                            className={`w-full px-3 py-2 rounded-xl flex items-center justify-between gap-3 text-left transition-all cursor-pointer group ${
                              isSelected
                                ? 'bg-neutral-850 border border-emerald-500/40 text-white'
                                : 'bg-transparent border border-transparent hover:bg-neutral-850/60 text-neutral-300'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                                item.type === 'mock'
                                  ? 'bg-purple-500/15 text-purple-400 border border-purple-500/30'
                                  : 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                              }`}>
                                {item.type === 'mock' ? (
                                  <Sparkles className="w-3.5 h-3.5" />
                                ) : (
                                  <GraduationCap className="w-3.5 h-3.5" />
                                )}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span className="text-xs sm:text-[13px] font-semibold text-neutral-100 group-hover:text-emerald-300 transition-colors truncate">
                                    {item.title}
                                  </span>
                                </div>
                                <p className="text-[11px] text-neutral-400 truncate mt-0.5">
                                  <span className="text-emerald-400/90 font-medium">{item.subject}</span>
                                  {dateInfo?.fullFormatted && (
                                    <span className="text-neutral-500 ml-1.5 font-mono">
                                      • {dateInfo.fullFormatted}
                                    </span>
                                  )}
                                  {item.content && (
                                    <span className="text-neutral-500 ml-1.5 truncate">
                                      • {item.content.slice(0, 40)}...
                                    </span>
                                  )}
                                </p>
                              </div>
                            </div>

                            <span className={`text-[10px] px-2 py-0.5 rounded-md font-medium shrink-0 border ${
                              item.type === 'mock'
                                ? 'bg-purple-500/10 text-purple-300 border-purple-500/25'
                                : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                            }`}>
                              {item.typeLabel}
                            </span>
                          </button>
                        );
                      })
                    ) : (
                      <div className="py-6 px-4 text-center">
                        <p className="text-xs text-neutral-400">
                          {mentionQuery ? `Nenhuma prova ou simulado encontrado com "${mentionQuery}".` : 'Nenhuma prova pendente encontrada no momento.'}
                        </p>
                      </div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <div className={`bg-[#212121] border border-neutral-800 focus-within:border-neutral-700 rounded-[28px] py-2 px-3 flex flex-col transition-all duration-300 shadow-xl overflow-hidden relative z-50`}>
              
              {/* Attached file tags */}
              {attachedFiles.length > 0 && (
                <div className="flex flex-wrap gap-2 px-3 py-2 border-b border-neutral-800 max-h-24 overflow-y-auto mb-1.5">
                  {attachedFiles.map((file, i) => (
                    <div key={i} className="flex items-center gap-1.5 bg-neutral-900 border border-neutral-700 px-2.5 py-1 rounded-xl text-[10px] text-neutral-300 animate-fadeIn">
                      <Paperclip className="w-3 h-3 text-neutral-400 shrink-0" />
                      <span className="truncate max-w-[140px] font-mono" title={file.name}>{file.name}</span>
                      <span className="text-[9px] text-neutral-500 font-mono">({formatFileSize(file.size)})</span>
                      <button
                        type="button"
                        onClick={() => removeAttachedFile(i)}
                        className="p-0.5 text-neutral-500 hover:text-red-400 hover:bg-neutral-800 rounded transition-colors cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Text Input Panel: All elements perfectly aligned on the horizontal axis */}
              <div className="flex items-center gap-2 w-full relative z-50 min-h-[36px]">
                
                {/* Plus Upload button */}
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title="Anexar arquivos (max 5)"
                  disabled={isLoading || isTyping || attachedFiles.length >= 5}
                  className="w-8 h-8 text-neutral-400 hover:text-white rounded-full transition-all flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-30 self-center"
                >
                  <Plus className="w-5 h-5" />
                </button>

                {/* Input TextArea */}
                <textarea
                  ref={textareaRef}
                  rows={1}
                  placeholder="Digite algo ou @ para anexar alguma prova..."
                  value={inputText}
                  style={{ resize: 'none', overflowY: 'hidden', height: '32px', minHeight: '32px' }}
                  onChange={(e) => {
                    const val = e.target.value;
                    setInputText(val);

                    // Auto-resize textarea smoothly without showing scrollbar arrows
                    e.target.style.height = 'auto';
                    const scrollH = e.target.scrollHeight;
                    e.target.style.height = `${Math.min(Math.max(scrollH, 32), 200)}px`;
                    e.target.style.overflowY = scrollH > 200 ? 'auto' : 'hidden';

                    // Detect @ mention trigger
                    const cursorPos = e.target.selectionStart || val.length;
                    const textBeforeCursor = val.slice(0, cursorPos);
                    const atMatch = textBeforeCursor.match(/@([^@\s]*)$/);

                    if (atMatch) {
                      setMentionQuery(atMatch[1]);
                      setShowMentionPopup(true);
                      setActiveMentionIndex(0);
                    } else {
                      setShowMentionPopup(false);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (showMentionPopup && filteredMentionExams.length > 0) {
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        setActiveMentionIndex(prev => (prev + 1) % filteredMentionExams.length);
                        return;
                      }
                      if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setActiveMentionIndex(prev => (prev - 1 + filteredMentionExams.length) % filteredMentionExams.length);
                        return;
                      }
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleSelectExamMention(filteredMentionExams[activeMentionIndex]);
                        return;
                      }
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        setShowMentionPopup(false);
                        return;
                      }
                    }

                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSendMessage();
                    }
                  }}
                  disabled={isLoading || isTyping}
                  className="athenas-chat-textarea flex-1 min-w-0 bg-transparent border-none focus:ring-0 focus:outline-none outline-none text-xs md:text-[14px] text-neutral-200 placeholder-neutral-500 px-2 py-1.5 resize-none min-h-[32px] max-h-[200px] leading-[20px] overflow-hidden select-text self-center [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
                />

                {/* "Pensar" reasoning toggle button with tooltip notice */}
                <div className="relative flex items-center shrink-0 self-center">
                  {(isHoveringThinkingBtn || showThinkingNoticeBriefly) && (
                    <div className="absolute bottom-full mb-2.5 right-0 sm:right-auto sm:left-1/2 sm:-translate-x-1/2 px-3 py-1.5 bg-neutral-900 border border-emerald-500/40 text-emerald-300 font-medium text-[11px] rounded-xl shadow-2xl whitespace-nowrap z-50 animate-fadeIn flex items-center gap-1.5 pointer-events-none drop-shadow-[0_4px_12px_rgba(0,0,0,0.8)]">
                      <Clock className="w-3 h-3 text-emerald-400 shrink-0" />
                      <span>A Resposta pode demorar até 3x mais para ser gerada</span>
                      <div className="absolute -bottom-1.5 right-4 sm:right-auto sm:left-1/2 sm:-translate-x-1/2 w-0 h-0 border-l-[6px] border-l-transparent border-r-[6px] border-r-transparent border-t-[6px] border-t-neutral-900" />
                    </div>
                  )}

                  <button
                    type="button"
                    onMouseEnter={() => setIsHoveringThinkingBtn(true)}
                    onMouseLeave={() => setIsHoveringThinkingBtn(false)}
                    onClick={() => {
                      setIsThinkingActive(prev => !prev);
                      setShowThinkingNoticeBriefly(true);
                      setTimeout(() => setShowThinkingNoticeBriefly(false), 3000);
                    }}
                    title="A Resposta pode demorar até 3x mais para ser gerada"
                    disabled={isLoading || isTyping}
                    className={`h-8 px-3 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 transition-all duration-200 cursor-pointer border select-none shrink-0 self-center ${
                      isThinkingActive
                        ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300 shadow-sm shadow-emerald-500/15 ring-1 ring-emerald-500/30'
                        : 'bg-neutral-850 hover:bg-neutral-800 border-neutral-750/70 text-neutral-400 hover:text-neutral-200'
                    }`}
                  >
                    <Brain className={`w-3.5 h-3.5 transition-transform duration-200 shrink-0 ${isThinkingActive ? 'text-emerald-400 animate-pulse scale-105' : 'text-neutral-400'}`} />
                    <span className="font-sans font-medium text-xs leading-none">Pensar</span>
                  </button>
                </div>

                {/* Send button */}
                <button
                  id="btn-wsm-chat-send"
                  onClick={() => handleSendMessage()}
                  disabled={isLoading || isTyping || (!inputText.trim() && attachedFiles.length === 0)}
                  title="Enviar pergunta"
                  className="relative z-50 w-8 h-8 bg-white disabled:bg-[#333333] text-black disabled:text-neutral-500 rounded-full transition-all flex items-center justify-center shrink-0 cursor-pointer disabled:cursor-not-allowed hover:bg-neutral-200 duration-300 shadow-sm self-center"
                >
                  <ArrowUp className="w-4 h-4 stroke-[2.5]" />
                </button>
              </div>
            </div>

            {/* Disclaimer text: visible only when chat has not started (messages.length === 0) */}
            <div
              className={`transition-all duration-300 ease-out overflow-hidden ${
                messages.length === 0
                  ? 'max-h-12 opacity-100 mt-2'
                  : 'max-h-0 opacity-0 mt-0 pointer-events-none'
              }`}
            >
              <p className="text-[10px] text-neutral-550 text-center select-none">
                O Athenas AI pode cometer erros de interpretação. Verifique informações importantes.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* 4. LATERAL DRAWER FOR WEB SOURCES */}
      <SourcesDrawer
        isOpen={isSourcesDrawerOpen}
        onClose={() => setIsSourcesDrawerOpen(false)}
        sources={drawerSources}
        activeSourceUrl={activeSourceUrl}
      />

      {/* 5. INTERACTIVE QUIZ FULLSCREEN MODAL */}
      {activeQuiz && (
        <InteractiveQuizModal
          quiz={activeQuiz}
          onClose={() => setActiveQuiz(null)}
          onSendToAi={(reportText) => {
            handleSendMessage(reportText);
          }}
        />
      )}
    </div>
  );
}
