import React, { useState, useEffect, useRef } from 'react';
import { 
  ClipboardList, 
  CheckCircle, 
  AlertCircle, 
  Clock, 
  ArrowRight, 
  BookOpen, 
  Eye, 
  ArrowLeft, 
  Check, 
  Sparkles, 
  Trophy,
  ArrowRightLeft,
  EyeOff,
  Lock,
  ShieldAlert,
  Monitor,
  Loader2,
  Flag,
  AlertTriangle,
  ChevronRight
} from 'lucide-react';
import { supabase } from '../supabase';
import { MockExam, MockExamQuestion, MockSubmission } from '../types';
import { logSystemAction } from '../utils/auditLogger';
import { parseExamSettings } from '../utils/examSettings';
import { matchesStudentTarget } from '../utils/targetMatcher';
import { areTurmasMatching } from '../utils/profileDb';
import { computeSubmissionXP } from '../utils/weeklyRanking';
import { normalizeScoreTo10, formatScorePtBR } from '../utils/scoreUtils';

interface StudentSimuladosProps {
  email: string;
  studentName: string;
  studentClass: string;
  initialExams?: MockExam[];
  isRoomContext?: boolean;
  onExamActiveChange?: (active: boolean) => void;
  onStudyForExam?: (theme: string, content: string) => void;
}

const activeAiProcessingSet = new Set<string>();

// Helper to silently request AI correction with 5s retry loop
async function processAiWrittenGradesWithRetry(
  submissionId: string,
  exam: MockExam,
  answers: Record<string, string | number>,
  initialManualGrades: Record<string, any> = {},
  onComplete?: (updatedGrades: Record<string, any>, newScore: number, newCorrectCount: number) => void
) {
  if (!submissionId || !exam || !exam.questions) return;
  if (activeAiProcessingSet.has(submissionId)) return;

  const aiQuestions = exam.questions.filter(q => 
    q.type === 'written' && 
    q.correctionType === 'ai' && 
    q.expectedAnswer && 
    q.expectedAnswer.trim().length > 0 &&
    !initialManualGrades[q.id]
  );

  if (aiQuestions.length === 0) return;

  activeAiProcessingSet.add(submissionId);
  const currentGrades = { ...initialManualGrades };

  try {
    for (const q of aiQuestions) {
      const studentAnswer = answers[q.id] ? String(answers[q.id]) : "";
      const qPts = q.points !== undefined && q.points > 0 ? q.points : 1.0;

      let success = false;
      let attemptCount = 0;

      while (!success && attemptCount < 3) {
        attemptCount += 1;
        try {
          const response = await fetch('/api/gemini/grade-written', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              questionText: q.text,
              studentAnswer: studentAnswer,
              expectedAnswer: q.expectedAnswer,
              points: qPts
            })
          });

          if (response.ok) {
            const data = await response.json();
            if (data && data.status) {
              currentGrades[q.id] = {
                status: data.status,
                pointsAwarded: data.pointsAwarded !== undefined ? data.pointsAwarded : (data.status === 'correct' ? qPts : data.status === 'half' ? qPts / 2 : 0),
                comment: data.comment || '',
                gradedBy: 'ai'
              };
              success = true;
            }
          }
        } catch (err) {
          console.warn(`Tentativa #${attemptCount} de correção por IA falhou:`, err);
        }

        if (!success && attemptCount < 3) {
          await new Promise(resolve => setTimeout(resolve, 1500));
        }
      }

      // Fallback if AI server response was unattainable after 3 attempts
      if (!success) {
        const sLower = String(studentAnswer).toLowerCase().trim();
        const eLower = String(q.expectedAnswer).toLowerCase().trim();
        if (!studentAnswer || sLower.length < 3) {
          currentGrades[q.id] = {
            status: 'wrong',
            pointsAwarded: 0,
            comment: 'Questão em branco ou resposta insuficiente.',
            gradedBy: 'ai_fallback'
          };
        } else {
          const expectedWords = eLower.split(/\W+/).filter(w => w.length > 3);
          const matchedWords = expectedWords.filter(w => sLower.includes(w));
          const ratio = expectedWords.length > 0 ? matchedWords.length / expectedWords.length : 0;
          if (ratio >= 0.4 || sLower.includes(eLower)) {
            currentGrades[q.id] = {
              status: 'correct',
              pointsAwarded: qPts,
              comment: 'Resposta atende aos critérios essenciais do gabarito oficial.',
              gradedBy: 'ai_fallback'
            };
          } else if (ratio >= 0.15 || sLower.length > 20) {
            currentGrades[q.id] = {
              status: 'half',
              pointsAwarded: qPts / 2,
              comment: 'Resposta parcial em relação ao gabarito da professora.',
              gradedBy: 'ai_fallback'
            };
          } else {
            currentGrades[q.id] = {
              status: 'wrong',
              pointsAwarded: 0,
              comment: 'Resposta incorreta ou divergente do gabarito.',
              gradedBy: 'ai_fallback'
            };
          }
        }
      }
    }

    // Calculate new score and correct count
    let totalScore = 0;
    let correctCount = 0;

    exam.questions.forEach(q => {
      const qPts = q.points !== undefined && q.points > 0 ? q.points : 1.0;
      const ans = answers[q.id];
      const hasAns = ans !== undefined && ans !== null && ans !== '' && ans !== 'undefined';

      if (q.type === 'multiple') {
        let expectedCorrect = q.correctOption;
        // If q is from a shuffled exam object that has originalIndices, resolve back to original index
        if (q.originalIndices && q.correctOption !== undefined) {
          expectedCorrect = q.originalIndices[q.correctOption];
        }
        if (hasAns && Number(ans) === expectedCorrect) {
          totalScore += qPts;
          correctCount += 1;
        }
      } else if (q.type === 'written') {
        const g = currentGrades[q.id];
        if (g) {
          totalScore += (g.pointsAwarded || 0);
          if (g.status === 'correct') correctCount += 1;
          else if (g.status === 'half') correctCount += 0.5;
        }
      }
    });

    totalScore = Math.round(totalScore * 10) / 10;
    correctCount = Math.round(correctCount * 10) / 10;

    try {
      const { data: currentSub } = await supabase
        .from('wsm_mock_submissions')
        .select('telemetry')
        .eq('id', submissionId)
        .single();
      
      let tel = currentSub?.telemetry;
      if (typeof tel === 'string') {
        try { tel = JSON.parse(tel); } catch { tel = {}; }
      }
      tel = { ...(tel && typeof tel === 'object' ? tel : {}), manual_grades: currentGrades };

      await supabase
        .from('wsm_mock_submissions')
        .update({
          telemetry: tel,
          score: totalScore,
          correct_count: correctCount
        })
        .eq('id', submissionId);
    } catch (dbErr) {
      console.error("Erro ao atualizar nota da IA no banco:", dbErr);
    }

    if (onComplete) {
      onComplete(currentGrades, totalScore, correctCount);
    }
  } finally {
    activeAiProcessingSet.delete(submissionId);
  }
}

export default function StudentSimulados({ 
  email, 
  studentName, 
  studentClass,
  initialExams,
  isRoomContext = false,
  onExamActiveChange,
  onStudyForExam
}: StudentSimuladosProps) {
  // Simulados states
  const [availableExams, setAvailableExams] = useState<MockExam[]>(initialExams || []);
  const [mySubmissions, setMySubmissions] = useState<MockSubmission[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(!initialExams || initialExams.length === 0);
  const [simuladosSubTab, setSimuladosSubTab] = useState<'pendentes' | 'realizados'>('pendentes');

  // Shared pure predicates guaranteeing 100% synchronization between counters and lists
  const isExamPending = (exam: MockExam) => {
    const sub = mySubmissions.find(s => s.mock_exam_id === exam.id);
    const isFinished = sub && sub.telemetry?.is_unfinished !== true;
    const isDeadlinePassed = exam.deadline ? new Date(exam.deadline).getTime() < new Date().getTime() : false;

    if (isFinished) return false;
    // If deadline has passed and student is not resuming an active unfinished attempt, exclude from pending
    if (isDeadlinePassed && !sub?.telemetry?.is_unfinished) return false;

    return true;
  };

  const isExamCompleted = (exam: MockExam) => {
    const sub = mySubmissions.find(s => s.mock_exam_id === exam.id);
    return Boolean(sub && sub.telemetry?.is_unfinished !== true);
  };

  // Simulation states
  const [activeExam, setActiveExam] = useState<MockExam | null>(null);

  // Notify parent dashboard of exam activity state
  useEffect(() => {
    if (onExamActiveChange) {
      onExamActiveChange(!!activeExam);
    }
  }, [activeExam, onExamActiveChange]);
  const [reviewExam, setReviewExam] = useState<MockExam | null>(null);
  const [reviewSubmission, setReviewSubmission] = useState<MockSubmission | null>(null);

  // Form taking state: questionId -> optionIndex or string
  const [studentAnswers, setStudentAnswers] = useState<Record<string, string | number>>({});
  const [submitting, setSubmitting] = useState(false);
  const [examProgressIndex, setExamProgressIndex] = useState(0);

  // Telemetry state
  const [examStartTime, setExamStartTime] = useState<number>(0);
  const [questionStartTime, setQuestionStartTime] = useState<number>(0);
  const [telemetry, setTelemetry] = useState<Required<MockSubmission>['telemetry']>({
    totalTimeSeconds: 0,
    questionTimes: {},
    optionChanges: {},
    tabSwitches: 0,
    firstInteractionTime: ''
  });

  // Message banners
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Cheating Prevention, Fullscreen and Timer states
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showConfirmStart, setShowConfirmStart] = useState<MockExam | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(-1);
  const [showTimer, setShowTimer] = useState<boolean>(true);
  const [currentSubmissionId, setCurrentSubmissionId] = useState<string | null>(null);
  const [timeoutModalShown, setTimeoutModalShown] = useState<boolean>(false);
  const [markedForReview, setMarkedForReview] = useState<Record<string, boolean>>({});
  const [unansweredWarningData, setUnansweredWarningData] = useState<{
    unansweredIndices: number[];
    totalQuestions: number;
  } | null>(null);
  const [blockedActionToast, setBlockedActionToast] = useState<string | null>(null);
  const [infractionModal, setInfractionModal] = useState<{
    isOpen: boolean;
    count: number;
    reason: string;
  } | null>(null);
  const lastInfractionTimeRef = useRef<number>(0);

  const toggleMarkForReview = (questionId: string) => {
    setMarkedForReview(prev => ({
      ...prev,
      [questionId]: !prev[questionId]
    }));
  };

  // Refs to avoid stale closures in event listeners
  const originalExamRef = useRef<MockExam | null>(null);
  const telemetryRef = useRef(telemetry);
  const currentSubmissionIdRef = useRef(currentSubmissionId);
  const examStartTimeRef = useRef(examStartTime);
  const questionStartTimeRef = useRef(questionStartTime);
  const studentAnswersRef = useRef(studentAnswers);
  const examProgressIndexRef = useRef(examProgressIndex);

  useEffect(() => { telemetryRef.current = telemetry; }, [telemetry]);
  useEffect(() => { currentSubmissionIdRef.current = currentSubmissionId; }, [currentSubmissionId]);
  useEffect(() => { examStartTimeRef.current = examStartTime; }, [examStartTime]);
  useEffect(() => { questionStartTimeRef.current = questionStartTime; }, [questionStartTime]);
  useEffect(() => { studentAnswersRef.current = studentAnswers; }, [studentAnswers]);
  useEffect(() => { examProgressIndexRef.current = examProgressIndex; }, [examProgressIndex]);

  // Real-time progress and telemetry synchronization helper
  const mapShuffledToOriginal = (rawAnswers: Record<string, string | number>) => {
    if (!activeExam || !activeExam.questions) return rawAnswers;
    const mapped: Record<string, string | number> = {};
    activeExam.questions.forEach(q => {
      const studentAns = rawAnswers[q.id];
      const hasAns = studentAns !== undefined && studentAns !== null && studentAns !== '' && studentAns !== 'undefined';
      if (hasAns) {
        if (q.type === 'multiple' && q.originalIndices) {
          const numAns = Number(studentAns);
          if (!isNaN(numAns) && typeof studentAns !== 'boolean') {
            const mappedIdx = q.originalIndices[numAns];
            mapped[q.id] = mappedIdx !== undefined ? mappedIdx : studentAns;
          } else {
            mapped[q.id] = studentAns;
          }
        } else {
          mapped[q.id] = studentAns;
        }
      }
    });
    return mapped;
  };

  const mapOriginalToShuffled = (rawAnswers: Record<string, string | number>, questionsList: MockExamQuestion[]) => {
    const restored: Record<string, string | number> = {};
    questionsList.forEach(q => {
      const origAns = rawAnswers[q.id];
      const hasAns = origAns !== undefined && origAns !== null && origAns !== '' && origAns !== 'undefined';
      if (hasAns) {
        if (q.type === 'multiple' && q.originalIndices) {
          const numAns = Number(origAns);
          if (!isNaN(numAns) && typeof origAns !== 'boolean') {
            const shuffledPos = q.originalIndices.indexOf(numAns);
            if (shuffledPos !== -1) {
              restored[q.id] = shuffledPos;
            }
          } else {
            restored[q.id] = origAns;
          }
        } else {
          restored[q.id] = origAns;
        }
      }
    });
    return restored;
  };

  const computeMasterExamScore = (
    originalQuestions: MockExamQuestion[],
    originalAnswers: Record<string, string | number>,
    manualGrades: Record<string, any> = {}
  ) => {
    if (!originalQuestions || originalQuestions.length === 0) {
      return { score: 0, correctCount: 0, totalQuestions: 0 };
    }
    let totalScore = 0;
    let correctCount = 0;

    originalQuestions.forEach(q => {
      const qPts = q.points !== undefined && q.points > 0 ? q.points : 1.0;
      const ans = originalAnswers[q.id];
      const hasAns = ans !== undefined && ans !== null && ans !== '' && ans !== 'undefined';

      if (q.type === 'multiple') {
        let expectedCorrect = q.correctOption;
        if (q.originalIndices && q.correctOption !== undefined) {
          expectedCorrect = q.originalIndices[q.correctOption];
        }
        if (hasAns && Number(ans) === expectedCorrect) {
          totalScore += qPts;
          correctCount += 1;
        }
      } else if (q.type === 'written') {
        const g = manualGrades[q.id];
        if (g) {
          totalScore += (g.pointsAwarded || 0);
          if (g.status === 'correct') correctCount += 1;
          else if (g.status === 'half') correctCount += 0.5;
        }
      }
    });

    totalScore = Math.round(totalScore * 10) / 10;
    correctCount = Math.round(correctCount * 10) / 10;

    return {
      score: totalScore,
      correctCount,
      totalQuestions: originalQuestions.length
    };
  };

  const getExamSubmissionStatus = (
    exam?: MockExam | null,
    submission?: MockSubmission | null
  ) => {
    if (!exam) {
      return {
        hasPendingWritten: false,
        isFullyGraded: true,
        isPurelyWritten: false,
        isPurelyObjective: true,
        isMixed: false,
        totalQuestions: 0,
        multipleCount: 0,
        writtenCount: 0,
        pendingWrittenCount: 0,
        gradedWrittenCount: 0,
        totalExamPoints: 10,
        objectivePoints: 0,
        objectiveEarned: 0,
        objectiveCorrectCount: 0,
        writtenPoints: 0,
        writtenEarned: 0,
        totalEarned: 0,
      };
    }

    const questions: MockExamQuestion[] = Array.isArray(exam.questions)
      ? exam.questions
      : typeof exam.questions === 'string'
      ? (() => {
          try {
            return JSON.parse(exam.questions);
          } catch {
            return [];
          }
        })()
      : [];

    const multipleQuestions = questions.filter(q => q.type === 'multiple');
    const writtenQuestions = questions.filter(q => q.type === 'written');

    const totalExamPoints = exam.total_points || questions.reduce((sum, q) => sum + (q.points !== undefined && q.points > 0 ? q.points : 1.0), 0) || 10;
    const objectivePoints = multipleQuestions.reduce((sum, q) => sum + (q.points !== undefined && q.points > 0 ? q.points : 1.0), 0);
    const writtenPoints = writtenQuestions.reduce((sum, q) => sum + (q.points !== undefined && q.points > 0 ? q.points : 1.0), 0);

    let manualGrades = submission?.manual_grades;
    if (!manualGrades || Object.keys(manualGrades).length === 0) {
      if (submission?.telemetry && typeof submission.telemetry === 'object' && submission.telemetry.manual_grades) {
        manualGrades = submission.telemetry.manual_grades;
      }
    }
    if (typeof manualGrades === 'string') {
      try { manualGrades = JSON.parse(manualGrades); } catch { manualGrades = {}; }
    }
    if (!manualGrades) manualGrades = {};

    const pendingWrittenQuestions = writtenQuestions.filter(q => {
      const ans = submission?.answers?.[q.id];
      const hasAns = ans !== undefined && ans !== null && ans !== '' && ans !== 'undefined';
      if (!hasAns) return false;
      return !manualGrades[q.id];
    });
    const gradedWrittenQuestions = writtenQuestions.filter(q => !!manualGrades[q.id]);

    const hasPendingWritten = pendingWrittenQuestions.length > 0;
    const isFullyGraded = !hasPendingWritten;
    const isPurelyWritten = writtenQuestions.length > 0 && multipleQuestions.length === 0;
    const isPurelyObjective = writtenQuestions.length === 0;
    const isMixed = writtenQuestions.length > 0 && multipleQuestions.length > 0;

    let objectiveEarned = 0;
    let objectiveCorrectCount = 0;
    if (submission && submission.answers) {
      multipleQuestions.forEach(q => {
        const qPts = q.points !== undefined && q.points > 0 ? q.points : 1.0;
        const ans = submission.answers[q.id];
        const hasAns = ans !== undefined && ans !== null && ans !== '' && ans !== 'undefined';
        let expectedCorrect = q.correctOption;
        if (q.originalIndices && q.correctOption !== undefined) {
          expectedCorrect = q.originalIndices[q.correctOption];
        }
        if (hasAns && Number(ans) === expectedCorrect) {
          objectiveEarned += qPts;
          objectiveCorrectCount += 1;
        }
      });
    }

    let writtenEarned = 0;
    gradedWrittenQuestions.forEach(q => {
      const g = manualGrades[q.id];
      if (g) {
        writtenEarned += (g.pointsAwarded || 0);
      }
    });

    objectiveEarned = Math.round(objectiveEarned * 10) / 10;
    writtenEarned = Math.round(writtenEarned * 10) / 10;
    const totalEarned = Math.round((objectiveEarned + writtenEarned) * 10) / 10;

    return {
      hasPendingWritten,
      isFullyGraded,
      isPurelyWritten,
      isPurelyObjective,
      isMixed,
      totalQuestions: questions.length,
      multipleCount: multipleQuestions.length,
      writtenCount: writtenQuestions.length,
      pendingWrittenCount: pendingWrittenQuestions.length,
      gradedWrittenCount: gradedWrittenQuestions.length,
      totalExamPoints,
      objectivePoints,
      objectiveEarned,
      objectiveCorrectCount,
      writtenPoints,
      writtenEarned,
      totalEarned,
    };
  };

  const computeExamScore = (answersMap: Record<string, string | number>) => {
    const origExam = originalExamRef.current || (activeExam ? availableExams.find(e => e.id === activeExam.id) : null);
    const mapped = mapShuffledToOriginal(answersMap);
    if (origExam && origExam.questions) {
      return computeMasterExamScore(origExam.questions, mapped);
    }
    if (!activeExam || !activeExam.questions) return { score: 0, correctCount: 0, totalQuestions: 0 };
    return computeMasterExamScore(activeExam.questions, mapped);
  };

  const saveProgressToDb = async (answers: any, tele: any) => {
    const subId = currentSubmissionIdRef.current;
    if (!subId) return;
    try {
      const dbAnswers = mapShuffledToOriginal(answers || {});
      await supabase
        .from('wsm_mock_submissions')
        .update({
          answers: dbAnswers,
          telemetry: tele
        })
        .eq('id', subId);
    } catch (err) {
      console.error("Erro ao sincronizar progresso no banco:", err);
    }
  };

  const loadStudentSimulados = async () => {
    try {
      const cleanEmail = (email || '').toLowerCase().trim();

      // Resolve student cohort if studentClass is not passed or empty
      let effectiveClass = studentClass || '';
      if (!effectiveClass && cleanEmail) {
        try {
          const { data: prof } = await supabase
            .from('wsm_user_profiles')
            .select('turma')
            .eq('email', cleanEmail)
            .maybeSingle();
          if (prof?.turma) effectiveClass = prof.turma;
        } catch {
          // ignore
        }
      }

      // 1. Fetch virtual classes the student is enrolled in
      let studentVirtualClasses: any[] = [];
      let allDbVClasses: any[] = [];
      try {
        const { data: dbVCls } = await supabase
          .from('wsm_virtual_classes')
          .select('*');
        if (dbVCls) {
          allDbVClasses = dbVCls;
          studentVirtualClasses = dbVCls.filter((vc: any) => {
            let emails: string[] = [];
            if (Array.isArray(vc.student_emails)) {
              emails = vc.student_emails.map((e: any) => String(e).toLowerCase().trim());
            } else if (typeof vc.student_emails === 'string') {
              try {
                const parsed = JSON.parse(vc.student_emails);
                if (Array.isArray(parsed)) emails = parsed.map((e: any) => String(e).toLowerCase().trim());
              } catch {
                emails = vc.student_emails.split(',').map((s: string) => s.trim().toLowerCase()).filter(Boolean);
              }
            }
            const hasEmail = emails.includes(cleanEmail);
            const matchesCohort = effectiveClass ? areTurmasMatching(vc.name, effectiveClass) || vc.access_code === effectiveClass : false;
            return hasEmail || matchesCohort;
          });
        }
      } catch (vcErr) {
        console.warn("Could not load virtual classes in StudentSimulados:", vcErr);
      }

      // 2. Fetch submissions FIRST for this student email using case-insensitive ilike
      let parsedSubs: any[] = [];
      const { data: dbSubmissions, error: subErr } = await supabase
        .from('wsm_mock_submissions')
        .select('*')
        .ilike('student_email', cleanEmail)
        .order('submitted_at', { ascending: false });

      if (!subErr && dbSubmissions) {
        parsedSubs = dbSubmissions.map(sub => {
          let tel = sub.telemetry;
          if (typeof tel === 'string') {
            try {
              tel = JSON.parse(tel);
            } catch {
              tel = null;
            }
          }
          let mg = sub.manual_grades;
          if (typeof mg === 'string') {
            try {
              mg = JSON.parse(mg);
            } catch {
              mg = null;
            }
          }
          if ((!mg || Object.keys(mg).length === 0) && tel && typeof tel === 'object' && tel.manual_grades) {
            mg = tel.manual_grades;
          }
          return {
            ...sub,
            telemetry: tel,
            manual_grades: mg || {}
          };
        });
        setMySubmissions(parsedSubs);
        setReviewSubmission(prev => {
          if (!prev) return null;
          const updated = parsedSubs.find((s: any) => s.id === prev.id || (prev.mock_exam_id && s.mock_exam_id === prev.mock_exam_id));
          return updated ? { ...prev, ...updated } : prev;
        });
      }

      const submittedExamIds = new Set(parsedSubs.map((s: any) => s.mock_exam_id).filter(Boolean));

      // 3. Fetch all active mock exams (simulados) from DB (exclude drafts)
      let filteredExamsList: any[] = [];
      const { data: dbExams, error: exErr } = await supabase
        .from('wsm_mock_exams')
        .select('*')
        .order('created_at', { ascending: false });

      if (!exErr && dbExams) {
        const normalizedDbExams = dbExams.map((exam: any) => {
          let qs = exam.questions;
          if (typeof qs === 'string') {
            try { qs = JSON.parse(qs); } catch { qs = []; }
          }
          return {
            ...exam,
            questions: Array.isArray(qs) ? qs : []
          };
        });

        // Find if studentClass matches any virtual class the student is in (by name, ID or access code)
        const selectedVC = isRoomContext
          ? (allDbVClasses.find((vc: any) => vc.name === studentClass || vc.id === studentClass || vc.access_code === studentClass || areTurmasMatching(vc.name, studentClass)) ||
             studentVirtualClasses.find((vc: any) => vc.name === studentClass || vc.id === studentClass || vc.access_code === studentClass || areTurmasMatching(vc.name, studentClass)))
          : undefined;

        const studentVCIdentifiers: string[] = [];
        studentVirtualClasses.forEach((vc: any) => {
          if (vc.id) studentVCIdentifiers.push(vc.id);
          if (vc.name) studentVCIdentifiers.push(vc.name);
          if (vc.access_code) studentVCIdentifiers.push(vc.access_code);
        });
        if (effectiveClass) studentVCIdentifiers.push(effectiveClass);
        if (studentClass) studentVCIdentifiers.push(studentClass);

        const filteredExams = normalizedDbExams.filter((exam: any) => {
          // ALWAYS include exams that the student has already submitted or started
          if (submittedExamIds.has(exam.id)) return true;

          const { settings } = parseExamSettings(exam.description || '');
          if (settings.is_draft || exam.is_draft === true || exam.status === 'draft') return false;

          const target = exam.class_name;
          if (!target) return false;

          if (isRoomContext) {
            const roomIdentifiers = [
              studentClass,
              selectedVC?.id,
              selectedVC?.name,
              selectedVC?.access_code
            ].filter(Boolean) as string[];

            return matchesStudentTarget(
              target,
              cleanEmail,
              studentClass || effectiveClass,
              roomIdentifiers
            );
          }

          return matchesStudentTarget(target, cleanEmail, effectiveClass, studentVCIdentifiers);
        });

        filteredExamsList = [...filteredExams];

        // Synthesize fallback exam objects for any submissions whose exam record might be missing
        parsedSubs.forEach(sub => {
          if (sub.mock_exam_id) {
            const exists = filteredExamsList.some((e: any) => e.id === sub.mock_exam_id);
            if (!exists) {
              const fallbackExam: any = {
                id: sub.mock_exam_id,
                title: sub.mock_exam_title || `Simulado (${sub.student_class || 'Realizado'})`,
                description: 'Simulado concluído.',
                subject: sub.subject || 'Geral',
                class_name: sub.student_class || '',
                questions: [],
                total_points: sub.total_questions || 10,
                created_at: sub.submitted_at || new Date().toISOString()
              };
              filteredExamsList.push(fallbackExam);
            }
          }
        });

        setAvailableExams(filteredExamsList);
      }

      // Auto trigger AI evaluation in background for any submission with pending AI written questions
      parsedSubs.forEach(sub => {
        if (!sub.telemetry?.is_unfinished) {
          const exam = filteredExamsList.find((e: any) => e.id === sub.mock_exam_id);
          if (exam) {
            processAiWrittenGradesWithRetry(
              sub.id,
              exam,
              sub.answers || {},
              sub.manual_grades || {},
              (updatedGrades, newScore, newCorrect) => {
                setMySubmissions(prev => prev.map(s => s.id === sub.id ? { ...s, manual_grades: updatedGrades, score: newScore, correct_count: newCorrect } : s));
                setReviewSubmission(prev => prev && prev.id === sub.id ? { ...prev, manual_grades: updatedGrades, score: newScore, correct_count: newCorrect } : prev);
              }
            );
          }
        }
      });
    } catch (err) {
      console.error("Erro ao carregar simulados para o aluno:", err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadStudentSimulados();
    const interval = setInterval(loadStudentSimulados, 7000);
    return () => clearInterval(interval);
  }, [email, studentClass]);

  // Register an infraction event (tab switch, window blur, fullscreen exit)
  const registerInfraction = (reason: string) => {
    if (!activeExam) return;
    const { settings } = parseExamSettings(activeExam.description);
    const isControlled = settings.mode === 'controlled' || settings.is_controlled === true;
    if (!isControlled) return;

    const now = Date.now();
    // Throttle duplicate events within 1.5 seconds (e.g. blur followed immediately by visibilitychange)
    if (now - lastInfractionTimeRef.current < 1500) {
      return;
    }
    lastInfractionTimeRef.current = now;

    const currentCount = (telemetryRef.current.tabSwitches || 0) + 1;
    const nowIso = new Date().toISOString();

    const existingLogs = Array.isArray((telemetryRef.current as any).infracoes_log)
      ? (telemetryRef.current as any).infracoes_log
      : [];

    const updatedLogs = [
      ...existingLogs,
      {
        count: currentCount,
        reason,
        timestamp: nowIso
      }
    ];

    const nextTelemetry = {
      ...telemetryRef.current,
      tabSwitches: currentCount,
      infracoes_log: updatedLogs
    };

    setTelemetry(nextTelemetry);
    saveProgressToDb(studentAnswersRef.current, nextTelemetry);

    logSystemAction({
      userEmail: email.toLowerCase(),
      userName: studentName,
      role: 'student',
      action: 'VIOLATION_ANTICOLA',
      details: `Infração #${currentCount}/3 no simulado "${activeExam.title}": ${reason}`,
      metadata: { examId: activeExam.id, infractionCount: currentCount, reason }
    }).catch(err => console.error(err));

    if (currentCount >= 3) {
      handleViolationSubmit();
    } else {
      setInfractionModal({
        isOpen: true,
        count: currentCount,
        reason
      });
    }
  };

  // Track tab switches and window blur during active exam - ONLY for controlled exams
  useEffect(() => {
    if (!activeExam) return;
    const { settings } = parseExamSettings(activeExam.description);
    const isControlled = settings.mode === 'controlled' || settings.is_controlled === true;
    if (!isControlled) return;

    const handleVisibilityChange = () => {
      if (document.hidden) {
        registerInfraction("Troca de aba ou janela minimizada detectada.");
      }
    };

    const handleWindowBlur = () => {
      // Trigger infraction on window blur (e.g. Alt+Tab, click on other apps)
      registerInfraction("Saída do foco da prova (clique fora, Alt+Tab ou troca de aplicativo).");
    };
    
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("blur", handleWindowBlur);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("blur", handleWindowBlur);
    };
  }, [activeExam]);

  // Warn on page reload/close when exam is active
  useEffect(() => {
    if (!activeExam) return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      const { settings } = parseExamSettings(activeExam.description);
      const isControlled = settings.mode === 'controlled' || settings.is_controlled === true;
      if (isControlled) {
        e.preventDefault();
        e.returnValue = "Você está no meio de um simulado controlado. Se você sair ou recarregar, sua tentativa será encerrada!";
        return e.returnValue;
      }
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [activeExam]);

  // Periodic interval (every 15s) to sync elapsed time and active question telemetry with database
  useEffect(() => {
    if (!activeExam) return;

    const interval = setInterval(() => {
      if (activeExam) {
        const totalTimeSpentSeconds = Math.round((Date.now() - examStartTimeRef.current) / 1000);
        const currentQId = activeExam.questions[examProgressIndexRef.current]?.id;
        const timeSpentOnCurrentQ = Math.round((Date.now() - questionStartTime) / 1000);

        const nextTelemetry = {
          ...telemetryRef.current,
          totalTimeSeconds: totalTimeSpentSeconds,
        };
        if (currentQId) {
          nextTelemetry.questionTimes = {
            ...nextTelemetry.questionTimes,
            [currentQId]: (nextTelemetry.questionTimes[currentQId] || 0) + timeSpentOnCurrentQ
          };
        }

        setTelemetry(nextTelemetry);
        saveProgressToDb(studentAnswersRef.current, nextTelemetry);
        setQuestionStartTime(Date.now()); // reset current slice
      }
    }, 15000);

    return () => clearInterval(interval);
  }, [activeExam]);

  // Fisher-Yates shuffle helper
  const shuffleArray = <T,>(array: T[]): T[] => {
    const arr = [...array];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const temp = arr[i];
      arr[i] = arr[j];
      arr[j] = temp;
    }
    return arr;
  };

  // Helper to trigger fullscreen
  const requestFullscreen = async () => {
    try {
      const elem: any = document.documentElement;
      if (elem.requestFullscreen) {
        await elem.requestFullscreen();
      } else if (elem.webkitRequestFullscreen) {
        await elem.webkitRequestFullscreen();
      } else if (elem.mozRequestFullScreen) {
        await elem.mozRequestFullScreen();
      } else if (elem.msRequestFullscreen) {
        await elem.msRequestFullscreen();
      }
      setIsFullscreen(true);
    } catch (err) {
      console.warn("Fullscreen request error (e.g. sandbox/iframe):", err);
      setIsFullscreen(true);
    }
  };

  const wasInFullscreenRef = useRef<boolean>(false);

  // Fullscreen monitor useEffect
  useEffect(() => {
    if (!activeExam) {
      setIsFullscreen(false);
      wasInFullscreenRef.current = false;
      return;
    }

    const { settings } = parseExamSettings(activeExam.description);
    const isCont = settings.mode === 'controlled' || settings.is_controlled === true;
    if (!isCont) {
      setIsFullscreen(true); // Always true for normal exams to bypass fullscreen overlay & blur
      return;
    }

    const checkFullscreen = () => {
      const isFull = !!(
        document.fullscreenElement ||
        (document as any).webkitFullscreenElement ||
        (document as any).mozFullScreenElement ||
        (document as any).msFullscreenElement
      );
      setIsFullscreen(isFull);

      if (isFull) {
        wasInFullscreenRef.current = true;
      } else if (wasInFullscreenRef.current) {
        // Only trigger exit violation if student was actively in fullscreen previously
        registerInfraction("Saída do modo tela cheia obrigatório.");
      }
    };

    document.addEventListener('fullscreenchange', checkFullscreen);
    document.addEventListener('webkitfullscreenchange', checkFullscreen);
    document.addEventListener('mozfullscreenchange', checkFullscreen);
    document.addEventListener('MSFullscreenChange', checkFullscreen);

    const initialIsFull = !!(
      document.fullscreenElement ||
      (document as any).webkitFullscreenElement ||
      (document as any).mozFullScreenElement ||
      (document as any).msFullscreenElement
    );
    setIsFullscreen(initialIsFull);
    if (initialIsFull) {
      wasInFullscreenRef.current = true;
    }

    return () => {
      document.removeEventListener('fullscreenchange', checkFullscreen);
      document.removeEventListener('webkitfullscreenchange', checkFullscreen);
      document.removeEventListener('mozfullscreenchange', checkFullscreen);
      document.removeEventListener('MSFullscreenChange', checkFullscreen);
    };
  }, [activeExam]);

  // Copy, Select, ContextMenu & Key shortcuts blockers for online exams
  useEffect(() => {
    if (!activeExam) return;

    // Apply document & body styles to block selection across the entire page
    document.body.classList.add('exam-session-active');
    document.body.style.userSelect = 'none';
    (document.body.style as any).webkitUserSelect = 'none';

    const { settings } = parseExamSettings(activeExam.description);
    const isCont = settings.mode === 'controlled' || settings.is_controlled === true;

    const showToast = (msg: string) => {
      setBlockedActionToast(msg);
      setTimeout(() => setBlockedActionToast(null), 2500);
    };

    const handleCopy = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement;
      if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')) {
        return; // Allow copying own response inside textarea if needed
      }
      e.preventDefault();
      e.stopPropagation();
      showToast("Seleção e cópia de texto bloqueadas durante a prova.");
    };

    const handleCut = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement;
      if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      showToast("Recorte de texto bloqueado durante a prova.");
    };

    const handlePaste = (e: ClipboardEvent) => {
      if (!isCont) return; // Only controlled exams track telemetry
      const pastedData = e.clipboardData?.getData('text') || '';
      if (pastedData.trim().length > 0) {
        const activeQ = activeExam.questions?.[examProgressIndex];
        const questionId = activeQ?.id || `q_${examProgressIndex + 1}`;
        const nowIso = new Date().toISOString();

        const newRecord = {
          questionId: questionId,
          questionIndex: examProgressIndex + 1,
          pastedContent: pastedData,
          timestamp: nowIso,
          charactersCount: pastedData.length
        };

        const currentPastes = Array.isArray((telemetryRef.current as any).pasted_texts)
          ? (telemetryRef.current as any).pasted_texts
          : [];

        const nextTelemetry = {
          ...telemetryRef.current,
          pasted_texts: [...currentPastes, newRecord]
        };

        setTelemetry(nextTelemetry);
        saveProgressToDb(studentAnswersRef.current, nextTelemetry);

        logSystemAction({
          userEmail: email.toLowerCase(),
          userName: studentName,
          role: 'student',
          action: 'PASTE_DETECTED',
          details: `Texto colado (${pastedData.length} caracteres) na Questão ${examProgressIndex + 1} do simulado "${activeExam.title}".`,
          metadata: { examId: activeExam.id, questionIndex: examProgressIndex + 1, pastedSnippet: pastedData.slice(0, 150), length: pastedData.length }
        }).catch(err => console.error(err));

        e.preventDefault();
        e.stopPropagation();
        showToast(`Colagem de texto (${pastedData.length} carac.) bloqueada e registrada no relatório.`);
      }
    };

    const handleSelectStart = (e: Event) => {
      const target = e.target as HTMLElement;
      if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')) {
        return; // allow cursor in inputs
      }
      e.preventDefault();
      e.stopPropagation();
      return false;
    };

    const handleSelectionChange = () => {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && sel.toString().length > 0) {
        const activeEl = document.activeElement;
        if (activeEl && (activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'INPUT')) {
          return;
        }
        sel.removeAllRanges();
      }
    };

    const handleDragStart = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };

    const handleContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      showToast("Menu de contexto desativado na prova.");
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const key = (e.key || '').toLowerCase();
      const isCtrlOrCmd = e.ctrlKey || e.metaKey;
      const target = e.target as HTMLElement;
      const isInInput = target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT');

      // Block F12 (DevTools)
      if (e.key === 'F12' || e.keyCode === 123) {
        e.preventDefault();
        e.stopPropagation();
        showToast("Inspecionar elemento bloqueado na prova.");
        return;
      }

      // Block PrintScreen
      if (e.key === 'PrintScreen' || key === 'printscreen' || e.keyCode === 44) {
        e.preventDefault();
        e.stopPropagation();
        showToast("Captura de tela bloqueada durante o simulado.");
        return;
      }

      // Block Ctrl+A (Select All) outside inputs
      if (isCtrlOrCmd && key === 'a' && !isInInput) {
        e.preventDefault();
        e.stopPropagation();
        showToast("Seleção de texto bloqueada durante o simulado.");
        return;
      }

      // Block Ctrl+C (Copy) outside inputs
      if (isCtrlOrCmd && key === 'c' && !isInInput) {
        e.preventDefault();
        e.stopPropagation();
        showToast("Cópia de texto bloqueada durante o simulado.");
        return;
      }

      // Block Ctrl+P, Ctrl+U, Ctrl+S
      if (isCtrlOrCmd && (key === 'p' || key === 'u' || key === 's')) {
        e.preventDefault();
        e.stopPropagation();
        showToast(`Atalho Ctrl+${key.toUpperCase()} bloqueado durante o simulado.`);
        return;
      }

      // Block DevTools shortcuts: Ctrl+Shift+I, Ctrl+Shift+J, Ctrl+Shift+C
      if (isCtrlOrCmd && e.shiftKey && (key === 'i' || key === 'j' || key === 'c')) {
        e.preventDefault();
        e.stopPropagation();
        showToast("Ferramentas de desenvolvedor bloqueadas.");
        return;
      }
    };

    window.addEventListener('copy', handleCopy, true);
    window.addEventListener('cut', handleCut, true);
    window.addEventListener('paste', handlePaste, true);
    window.addEventListener('selectstart', handleSelectStart, true);
    window.addEventListener('dragstart', handleDragStart, true);
    window.addEventListener('contextmenu', handleContextMenu, true);
    window.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('copy', handleCopy, true);
    document.addEventListener('cut', handleCut, true);
    document.addEventListener('selectstart', handleSelectStart, true);
    document.addEventListener('selectionchange', handleSelectionChange, true);
    document.addEventListener('contextmenu', handleContextMenu, true);
    document.addEventListener('keydown', handleKeyDown, true);

    return () => {
      document.body.classList.remove('exam-session-active');
      document.body.style.userSelect = '';
      (document.body.style as any).webkitUserSelect = '';

      window.removeEventListener('copy', handleCopy, true);
      window.removeEventListener('cut', handleCut, true);
      window.removeEventListener('paste', handlePaste, true);
      window.removeEventListener('selectstart', handleSelectStart, true);
      window.removeEventListener('dragstart', handleDragStart, true);
      window.removeEventListener('contextmenu', handleContextMenu, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('copy', handleCopy, true);
      document.removeEventListener('cut', handleCut, true);
      document.removeEventListener('selectstart', handleSelectStart, true);
      document.removeEventListener('selectionchange', handleSelectionChange, true);
      document.removeEventListener('contextmenu', handleContextMenu, true);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [activeExam]);

  // Timer countdown useEffect
  useEffect(() => {
    if (!activeExam || examStartTime <= 0) return;

    const { settings } = parseExamSettings(activeExam.description);
    const durationMin = settings.duration_minutes || 0;

    if (durationMin <= 0) {
      setRemainingSeconds(-1);
      return;
    }

    const extraMin = settings.student_extra_time?.[email.toLowerCase()] || 0;
    const totalAllowedSeconds = (durationMin + extraMin) * 60;

    const updateTimer = () => {
      const elapsedSeconds = Math.floor((Date.now() - examStartTime) / 1000);
      const rem = Math.max(0, totalAllowedSeconds - elapsedSeconds);
      setRemainingSeconds(rem);

      if (rem === 0) {
        clearInterval(timerInterval);
        handleTimeoutSubmit();
      }
    };

    updateTimer();
    const timerInterval = setInterval(updateTimer, 1000);

    return () => clearInterval(timerInterval);
  }, [activeExam, examStartTime]);

  // Start exam trigger - asks for single-attempt confirmation
  const handleStartExam = async (exam: MockExam) => {
    let targetExam = exam;
    let qs = targetExam.questions;
    if (typeof qs === 'string') {
      try { qs = JSON.parse(qs); } catch { qs = []; }
      targetExam = { ...targetExam, questions: Array.isArray(qs) ? qs : [] };
    }
    setShowConfirmStart(targetExam);

    // If questions aren't loaded yet, fetch immediately and update modal state
    if (!targetExam.questions || targetExam.questions.length === 0) {
      try {
        const { data: freshExam } = await supabase
          .from('wsm_mock_exams')
          .select('*')
          .eq('id', exam.id)
          .maybeSingle();
        if (freshExam) {
          let fetchedQs = freshExam.questions;
          if (typeof fetchedQs === 'string') {
            try { fetchedQs = JSON.parse(fetchedQs); } catch { fetchedQs = []; }
          }
          const populatedExam = {
            ...targetExam,
            ...freshExam,
            questions: Array.isArray(fetchedQs) ? fetchedQs : []
          };
          setShowConfirmStart(prev => prev && prev.id === exam.id ? populatedExam : prev);
          setAvailableExams(prev => prev.map(e => e.id === exam.id ? populatedExam : e));
        }
      } catch (err) {
        console.warn("Could not pre-load exam questions:", err);
      }
    }
  };

  // Actual confirm start exam inside modal
  const handleConfirmStartExam = async (exam: MockExam) => {
    setShowConfirmStart(null);
    setSubmitting(true);

    try {
      // 0. Ensure we have complete exam data with questions (fetch fresh from Supabase if needed)
      let fullExam: MockExam = { ...exam };
      let examQuestions: MockExamQuestion[] = Array.isArray(fullExam.questions)
        ? fullExam.questions
        : typeof fullExam.questions === 'string'
          ? (() => { try { return JSON.parse(fullExam.questions); } catch { return []; } })()
          : [];

      if ((!examQuestions || examQuestions.length === 0) && fullExam.id) {
        try {
          const { data: fetchedExam } = await supabase
            .from('wsm_mock_exams')
            .select('*')
            .eq('id', fullExam.id)
            .maybeSingle();

          if (fetchedExam) {
            let fetchedQs = fetchedExam.questions;
            if (typeof fetchedQs === 'string') {
              try { fetchedQs = JSON.parse(fetchedQs); } catch { fetchedQs = []; }
            }
            examQuestions = Array.isArray(fetchedQs) ? fetchedQs : [];
            fullExam = {
              ...fullExam,
              ...fetchedExam,
              questions: examQuestions
            };
            setAvailableExams(prev => prev.map(e => e.id === fullExam.id ? fullExam : e));
          }
        } catch (fetchExamErr) {
          console.warn("Could not fetch full exam details in handleConfirmStartExam:", fetchExamErr);
        }
      }

      // 1. Check if they already have an existing submission for this exam
      const cleanEmail = (email || '').toLowerCase().trim();
      const { data: existing, error: exCheckErr } = await supabase
        .from('wsm_mock_submissions')
        .select('*')
        .eq('mock_exam_id', fullExam.id)
        .ilike('student_email', cleanEmail);

      let subIdToUse: string | null = null;
      let existingAnswers: Record<string, string | number> = {};
      let originalStartTime: string | null = null;
      let unfinishedSub: any = null;

      if (existing && existing.length > 0) {
        // Parse telemetry for each existing item first
        const parsedExisting = existing.map(sub => {
          let tel = sub.telemetry;
          if (typeof tel === 'string') {
            try {
              tel = JSON.parse(tel);
            } catch {
              tel = null;
            }
          }
          return {
            ...sub,
            telemetry: tel
          };
        });

        // Check if there is an unfinished attempt (resume / extra time)
        unfinishedSub = parsedExisting.find(sub => sub.telemetry?.is_unfinished === true);
        if (unfinishedSub) {
          subIdToUse = unfinishedSub.id;
          existingAnswers = unfinishedSub.answers || {};
          originalStartTime = unfinishedSub.telemetry?.started_at || unfinishedSub.submitted_at;
        } else {
          const { settings } = parseExamSettings(fullExam.description);
          if (settings.is_controlled === true) {
            setErrorMsg("Você já realizou este simulado ou iniciou uma tentativa anterior. Não é permitido entrar novamente.");
            setSubmitting(false);
            return;
          }
          // For uncontrolled exams, allow creating a new submission
        }
      }

      // Check if deadline has passed for new attempts
      if (!subIdToUse && fullExam.deadline) {
        if (new Date(fullExam.deadline).getTime() < Date.now()) {
          setErrorMsg(`O prazo para realização deste simulado foi encerrado em ${new Date(fullExam.deadline).toLocaleString('pt-BR')}. Não é mais possível iniciar este simulado.`);
          setSubmitting(false);
          return;
        }
      }

      // 2. Request fullscreen immediately inside the button click gesture if controlled
      const { settings } = parseExamSettings(fullExam.description);
      if (settings.is_controlled === true) {
        requestFullscreen();
      }

      // 3. Create or read the submission
      if (!subIdToUse) {
        const nowIso = new Date().toISOString();
        const initialPayload = {
          mock_exam_id: fullExam.id,
          student_email: email.toLowerCase(),
          student_name: studentName,
          student_class: studentClass,
          answers: {},
          score: 0.0,
          total_questions: examQuestions.length,
          correct_count: 0,
          telemetry: {
            totalTimeSeconds: 0,
            questionTimes: {},
            optionChanges: {},
            tabSwitches: 0,
            firstInteractionTime: nowIso,
            is_unfinished: true,
            started_at: nowIso
          },
          submitted_at: nowIso
        };

        const { data: inserted, error: insertErr } = await supabase
          .from('wsm_mock_submissions')
          .insert(initialPayload)
          .select('*')
          .single();

        if (insertErr || !inserted) {
          throw new Error("Erro ao registrar início do simulado no banco de dados: " + (insertErr?.message || "Tente novamente"));
        }
        subIdToUse = inserted.id;
        originalStartTime = nowIso;
      }

      setCurrentSubmissionId(subIdToUse);
      originalExamRef.current = fullExam;

      const shouldShuffleOptions = (fullExam.shuffle_options === true) || (settings.shuffle_options === true);
      const shouldShuffleQuestions = (fullExam.shuffle_questions === true) || (settings.shuffle_questions === true);

      // Shuffling logic
      let finalQuestions = examQuestions.map(q => ({ ...q }));

      if (shouldShuffleOptions) {
        finalQuestions = finalQuestions.map(q => {
          if (q.type === 'multiple' && q.options && q.options.length > 0) {
            const optionsWithIdx = q.options.map((opt, idx) => ({ text: opt, originalIdx: idx }));
            const shuffled = shuffleArray(optionsWithIdx);

            const newOptions = shuffled.map(o => o.text);
            const originalIndices = shuffled.map(o => o.originalIdx);

            const originalCorrect = q.correctOption ?? 0;
            const newCorrectOption = originalIndices.indexOf(originalCorrect);

            return {
              ...q,
              options: newOptions,
              originalIndices: originalIndices,
              correctOption: newCorrectOption >= 0 ? newCorrectOption : 0
            };
          }
          return q;
        });
      }

      if (shouldShuffleQuestions) {
        finalQuestions = shuffleArray(finalQuestions);
      }

      // Sanitize questions for student active view (strip answers from active UI state to prevent client-side inspection during the exam)
      const sanitizedForStudentView = finalQuestions.map(q => {
        const { correctOption: _co, correct_option: _co2, ai_expected_criteria: _ai, expected_answer: _ea, ...safeQ } = q as any;
        return safeQ;
      });

      const shuffledExam: MockExam = {
        ...fullExam,
        questions: sanitizedForStudentView
      };

      // State updates
      setActiveExam(shuffledExam);
      setStudentAnswers(mapOriginalToShuffled(existingAnswers, finalQuestions));
      setExamProgressIndex(0);
      setErrorMsg('');
      setSuccessMsg('');
      setTimeoutModalShown(false);
      setMarkedForReview({});
      setUnansweredWarningData(null);

      let examStartTimestamp = Date.now();
      if (originalStartTime) {
        const startedAtMs = new Date(originalStartTime).getTime();
        if (!isNaN(startedAtMs)) {
          const wallClockElapsedSeconds = (Date.now() - startedAtMs) / 1000;
          const totalSavedSeconds = unfinishedSub?.telemetry?.totalTimeSeconds || 0;
          
          if (totalSavedSeconds > 0 && wallClockElapsedSeconds > totalSavedSeconds + 120) {
            examStartTimestamp = Date.now() - (totalSavedSeconds * 1000);
          } else {
            examStartTimestamp = startedAtMs;
          }
        }
      }
      setExamStartTime(examStartTimestamp);
      setQuestionStartTime(Date.now());

      setTelemetry({
        totalTimeSeconds: unfinishedSub?.telemetry?.totalTimeSeconds || 0,
        questionTimes: unfinishedSub?.telemetry?.questionTimes || {},
        optionChanges: unfinishedSub?.telemetry?.optionChanges || {},
        tabSwitches: unfinishedSub?.telemetry?.tabSwitches || 0,
        firstInteractionTime: unfinishedSub?.telemetry?.firstInteractionTime || originalStartTime || new Date().toISOString()
      });

      // Log start or resume action
      await logSystemAction({
        userEmail: email.toLowerCase(),
        userName: studentName,
        role: 'student',
        action: originalStartTime ? 'RESUME_SIMULADO' : 'START_SIMULADO',
        details: originalStartTime 
          ? `Retomou o simulado "${exam.title}".`
          : `Iniciou o simulado "${exam.title}".`,
        metadata: {
          examId: exam.id,
          title: exam.title
        }
      });

    } catch (err: any) {
      console.error(err);
      alert(err.message || "Erro ao iniciar o simulado.");
    } finally {
      setSubmitting(false);
    }
  };

  // Keep answer choice
  const handleAnswerChange = (qId: string, answer: string | number) => {
    setStudentAnswers(prev => {
      const nextAnswers = {
        ...prev,
        [qId]: answer
      };
      
      let nextTelemetry = telemetryRef.current;
      if (prev[qId] !== undefined && prev[qId] !== answer) {
        nextTelemetry = {
          ...nextTelemetry,
          optionChanges: {
            ...nextTelemetry.optionChanges,
            [qId]: (nextTelemetry.optionChanges[qId] || 0) + 1
          }
        };
        setTelemetry(nextTelemetry);
      }
      
      saveProgressToDb(nextAnswers, nextTelemetry);
      return nextAnswers;
    });
  };

  const changeQuestion = (newIndex: number) => {
    if (!activeExam) return;
    
    // Save time spent on current question
    const currentQId = activeExam.questions[examProgressIndex].id;
    const timeSpentOnCurrentQ = Math.round((Date.now() - questionStartTime) / 1000);
    const totalTimeSpentSeconds = Math.round((Date.now() - examStartTime) / 1000);
    
    const nextTelemetry = {
      ...telemetryRef.current,
      totalTimeSeconds: totalTimeSpentSeconds,
      questionTimes: {
        ...telemetryRef.current.questionTimes,
        [currentQId]: (telemetryRef.current.questionTimes[currentQId] || 0) + timeSpentOnCurrentQ
      }
    };
    
    setTelemetry(nextTelemetry);
    saveProgressToDb(studentAnswersRef.current, nextTelemetry);
    
    // Reset timer for new question
    setQuestionStartTime(Date.now());
    setExamProgressIndex(newIndex);
  };

  // Auto-submit when time is over
  const handleTimeoutSubmit = async () => {
    if (!activeExam) return;
    setSubmitting(true);

    try {
      // Exit fullscreen safely
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(err => console.error("Error exiting fullscreen:", err));
      }

      const origExam = originalExamRef.current || availableExams.find(e => e.id === activeExam.id) || activeExam;
      const mappedAnswers = mapShuffledToOriginal(studentAnswers);
      const { score: finalGrade, correctCount, totalQuestions: totalQuestionsCount } = computeMasterExamScore(origExam.questions, mappedAnswers);

      const totalTimeSpentSeconds = Math.round((Date.now() - examStartTime) / 1000);

      const finalTelemetry = {
        ...telemetry,
        totalTimeSeconds: totalTimeSpentSeconds,
        is_unfinished: false, // Closed!
        timeout_submitted: true, // Flagged as submitted by timeout
        violation: false,
        violation_submitted: false
      };

      const submissionPayload = {
        answers: mappedAnswers,
        score: finalGrade,
        total_questions: totalQuestionsCount,
        correct_count: correctCount,
        telemetry: finalTelemetry,
        submitted_at: new Date().toISOString()
      };

      if (currentSubmissionId) {
        await supabase
          .from('wsm_mock_submissions')
          .update(submissionPayload)
          .eq('id', currentSubmissionId);
      } else {
        await supabase
          .from('wsm_mock_submissions')
          .insert({
            mock_exam_id: activeExam.id,
            student_email: email.toLowerCase(),
            student_name: studentName,
            student_class: studentClass,
            ...submissionPayload
          });
      }

      // Log student timeout submission
      await logSystemAction({
        userEmail: email.toLowerCase(),
        userName: studentName,
        role: 'student',
        action: 'TIMEOUT_SIMULADO',
        details: `Simulado "${activeExam.title}" finalizado automaticamente por estourar o tempo limite. Nota: ${finalGrade.toFixed(2)}`,
        metadata: {
          examId: activeExam.id,
          title: activeExam.title,
          score: finalGrade,
          timeout: true
        }
      });

      setActiveExam(null);
      setCurrentSubmissionId(null);
      setTimeoutModalShown(true);
      loadStudentSimulados();

    } catch (err) {
      console.error("Erro no envio por timeout:", err);
      setActiveExam(null);
    } finally {
      setSubmitting(false);
    }
  };

  // Auto-submit when screen/fullscreen violations limit is exceeded (2x or more)
  const handleViolationSubmit = async () => {
    if (!activeExam) return;
    setSubmitting(true);

    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(err => console.error("Error exiting fullscreen:", err));
      }

      const origExam = originalExamRef.current || availableExams.find(e => e.id === activeExam.id) || activeExam;
      const mappedAnswers = mapShuffledToOriginal(studentAnswers);
      const { score: finalGrade, correctCount, totalQuestions: totalQuestionsCount } = computeMasterExamScore(origExam.questions, mappedAnswers);

      const totalTimeSpentSeconds = Math.round((Date.now() - examStartTime) / 1000);

      const finalTelemetry = {
        ...telemetry,
        totalTimeSeconds: totalTimeSpentSeconds,
        is_unfinished: false, // Closed!
        violation: true, // Closed due to violation!
        violation_submitted: true
      };

      const submissionPayload = {
        answers: mappedAnswers,
        score: finalGrade,
        total_questions: totalQuestionsCount,
        correct_count: correctCount,
        telemetry: finalTelemetry,
        submitted_at: new Date().toISOString()
      };

      if (currentSubmissionId) {
        await supabase
          .from('wsm_mock_submissions')
          .update(submissionPayload)
          .eq('id', currentSubmissionId);
      } else {
        await supabase
          .from('wsm_mock_submissions')
          .insert({
            mock_exam_id: activeExam.id,
            student_email: email.toLowerCase(),
            student_name: studentName,
            student_class: studentClass,
            ...submissionPayload
          });
      }

      await logSystemAction({
        userEmail: email.toLowerCase(),
        userName: studentName,
        role: 'student',
        action: 'VIOLATION_AUTO_SUBMIT',
        details: `Simulado "${activeExam.title}" finalizado e entregue automaticamente por violações repetidas de tela cheia/abas (${telemetry.tabSwitches} saídas detectadas). Nota: ${finalGrade.toFixed(2)}`,
        metadata: {
          examId: activeExam.id,
          title: activeExam.title,
          score: finalGrade,
          violation: true
        }
      });

      setActiveExam(null);
      setCurrentSubmissionId(null);
      alert(`SIMULADO ENCERRADO POR VIOLAÇÃO DE REGRA!\n\nFoi detectada a saída da tela da prova ou troca de aba.\n\nPara garantir a integridade dos testes, suas respostas marcadas até o momento foram enviadas para o seu professor.`);
      loadStudentSimulados();

    } catch (err: any) {
      console.error("Erro no envio por violação:", err);
      setActiveExam(null);
    } finally {
      setSubmitting(false);
    }
  };

  // Submit via voluntary abandonment (treats as final submit, closes attempt)
  const handleAbandonSubmit = async () => {
    if (!activeExam) return;
    setSubmitting(true);

    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(err => console.error("Error exiting fullscreen:", err));
      }

      const origExam = originalExamRef.current || availableExams.find(e => e.id === activeExam.id) || activeExam;
      const mappedAnswers = mapShuffledToOriginal(studentAnswers);
      const { score: finalGrade, correctCount, totalQuestions: totalQuestionsCount } = computeMasterExamScore(origExam.questions, mappedAnswers);

      const totalTimeSpentSeconds = Math.round((Date.now() - examStartTime) / 1000);

      const finalTelemetry = {
        ...telemetry,
        totalTimeSeconds: totalTimeSpentSeconds,
        is_unfinished: false, // Closed!
        abandoned: true
      };

      const submissionPayload = {
        answers: mappedAnswers,
        score: finalGrade,
        total_questions: totalQuestionsCount,
        correct_count: correctCount,
        telemetry: finalTelemetry,
        submitted_at: new Date().toISOString()
      };

      if (currentSubmissionId) {
        await supabase
          .from('wsm_mock_submissions')
          .update(submissionPayload)
          .eq('id', currentSubmissionId);
      } else {
        await supabase
          .from('wsm_mock_submissions')
          .insert({
            mock_exam_id: activeExam.id,
            student_email: email.toLowerCase(),
            student_name: studentName,
            student_class: studentClass,
            ...submissionPayload
          });
      }

      await logSystemAction({
        userEmail: email.toLowerCase(),
        userName: studentName,
        role: 'student',
        action: 'ABANDON_SIMULADO',
        details: `Aluno abandonou voluntariamente o simulado "${activeExam.title}". Prova finalizada e entregue. Nota parcial: ${finalGrade.toFixed(2)}`,
        metadata: {
          examId: activeExam.id,
          title: activeExam.title,
          score: finalGrade,
          abandoned: true
        }
      });

      setActiveExam(null);
      setCurrentSubmissionId(null);
      alert(`Simulado finalizado por abandono voluntário. Suas respostas feitas até o momento foram salvas e enviadas.`);
      loadStudentSimulados();

    } catch (err: any) {
      console.error("Erro ao abandonar simulado:", err);
      setActiveExam(null);
    } finally {
      setSubmitting(false);
    }
  };

  // Check for unanswered questions before submitting
  const handleSubmitExam = () => {
    if (!activeExam) return;
    setErrorMsg('');

    // Check for unanswered questions
    const unansweredIndices: number[] = [];
    activeExam.questions.forEach((q, idx) => {
      const a = studentAnswers[q.id];
      if (a === undefined || a === null || a === '' || a === 'undefined') {
        unansweredIndices.push(idx);
      }
    });

    if (unansweredIndices.length > 0) {
      setUnansweredWarningData({
        unansweredIndices,
        totalQuestions: activeExam.questions.length
      });
      return;
    }

    // All questions answered, proceed to final submission
    executeFinalSubmitExam();
  };

  // Submit Interactive Exam & execute auto-correction
  const executeFinalSubmitExam = async () => {
    if (!activeExam) return;
    setUnansweredWarningData(null);
    setErrorMsg('');
    setSubmitting(true);

    try {
      // Exit fullscreen safely
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(err => console.error("Error exiting fullscreen:", err));
      }

      const origExam = originalExamRef.current || availableExams.find(e => e.id === activeExam.id) || activeExam;
      const mappedAnswers = mapShuffledToOriginal(studentAnswers);
      const { score: finalGrade, correctCount, totalQuestions: totalQuestionsCount } = computeMasterExamScore(origExam.questions, mappedAnswers);
      const totalExamPoints = origExam.questions.reduce((sum, q) => sum + (q.points !== undefined && q.points > 0 ? q.points : 1.0), 0) || 10;
      
      // Complete telemetry
      const currentQId = activeExam.questions[examProgressIndex].id;
      const timeSpentOnCurrentQ = Math.round((Date.now() - questionStartTime) / 1000);
      const totalTimeSpentSeconds = Math.round((Date.now() - examStartTime) / 1000);
      
      const finalTelemetry = {
        ...telemetry,
        totalTimeSeconds: totalTimeSpentSeconds,
        questionTimes: {
          ...telemetry.questionTimes,
          [currentQId]: (telemetry.questionTimes[currentQId] || 0) + timeSpentOnCurrentQ
        },
        is_unfinished: false, // Closed!
        violation: false,
        violation_submitted: false
      };

      const submissionPayload = {
        mock_exam_id: activeExam.id,
        student_email: email.toLowerCase(),
        student_name: studentName,
        student_class: studentClass,
        answers: mappedAnswers,
        score: finalGrade,
        total_questions: totalQuestionsCount,
        correct_count: correctCount,
        telemetry: finalTelemetry,
        submitted_at: new Date().toISOString()
      };

      // Update existing if we have an active session id, otherwise insert
      let savedSubId = currentSubmissionId;
      if (currentSubmissionId) {
        const { error } = await supabase
          .from('wsm_mock_submissions')
          .update(submissionPayload)
          .eq('id', currentSubmissionId);
        if (error) throw error;
      } else {
        const { data: insertedData, error } = await supabase
          .from('wsm_mock_submissions')
          .insert(submissionPayload)
          .select('id')
          .single();
        if (error) throw error;
        if (insertedData) savedSubId = insertedData.id;
      }

      // Trigger silent AI grading in background with 5s retry loop
      if (savedSubId) {
        processAiWrittenGradesWithRetry(
          savedSubId,
          origExam,
          mappedAnswers,
          {},
          (updatedGrades, newScore, newCorrect) => {
            setReviewSubmission(prev => prev ? {
              ...prev,
              manual_grades: updatedGrades,
              score: newScore,
              correct_count: newCorrect
            } : null);
          }
        );
      }

      // Log student submission
      await logSystemAction({
        userEmail: email.toLowerCase(),
        userName: studentName,
        role: 'student',
        action: 'SUBMIT_SIMULADO',
        details: `Submeteu o simulado "${activeExam.title}". Gabarito: ${correctCount}/${totalQuestionsCount} acertos de múltipla escolha. Nota Objetiva: ${finalGrade.toFixed(2)} / ${totalExamPoints.toFixed(1)}`,
        metadata: {
          examId: activeExam.id,
          title: activeExam.title,
          score: finalGrade,
          correct: correctCount,
          total: totalQuestionsCount
        }
      });

      // Send immediate success message and review
      const writtenCount = origExam.questions.filter(q => q.type === 'written').length;
      const multipleCount = origExam.questions.filter(q => q.type === 'multiple').length;
      const hasWritten = writtenCount > 0;

      let successMsgText = '';
      if (hasWritten && multipleCount === 0) {
        successMsgText = `Simulado "${activeExam.title}" finalizado com sucesso! Questões discursivas enviadas para correção da professora.`;
      } else if (hasWritten && multipleCount > 0) {
        successMsgText = `Simulado "${activeExam.title}" finalizado com sucesso! Nota objetiva parcial: ${finalGrade.toFixed(1)} / ${totalExamPoints.toFixed(1)} pt(s). ⏳ Questões discursivas aguardando correção da professora.`;
      } else {
        successMsgText = `Simulado "${activeExam.title}" finalizado com sucesso! Nota calculada: ${finalGrade.toFixed(1)} / ${totalExamPoints.toFixed(1)} pt(s).`;
      }

      setSuccessMsg(successMsgText);
      setActiveExam(null);
      setCurrentSubmissionId(null);
      loadStudentSimulados();
      
      // Auto-open review of what they just made
      const reviewObj = {
        id: 'temp_rev_' + Date.now(),
        ...submissionPayload,
        submitted_at: new Date().toISOString()
      };
      setReviewExam(origExam);
      setReviewSubmission(reviewObj);
    } catch (err: any) {
      console.error(err);
      setErrorMsg(`Erro ao enviar o simulado: ${err.message || 'Tente de novo.'}`);
    } finally {
      setSubmitting(false);
    }
  };

  // Open existing submission review
  const handleOpenSubmissionReview = (exam: MockExam, submission: MockSubmission) => {
    setReviewExam(exam);
    setReviewSubmission(submission);
    setErrorMsg('');
    setSuccessMsg('');

    if (submission && exam) {
      processAiWrittenGradesWithRetry(
        submission.id,
        exam,
        submission.answers || {},
        submission.manual_grades || {},
        (updatedGrades, newScore, newCorrect) => {
          setMySubmissions(prev => prev.map(s => s.id === submission.id ? { ...s, manual_grades: updatedGrades, score: newScore, correct_count: newCorrect } : s));
          setReviewSubmission(prev => prev && prev.id === submission.id ? { ...prev, manual_grades: updatedGrades, score: newScore, correct_count: newCorrect } : prev);
        }
      );
    }
  };

  return (
    <div id="student-simulados-root" className="w-full relative">
      {successMsg && (
        <div className="max-w-[880px] mx-auto mb-5 p-3.5 bg-[rgba(52,211,153,0.12)] border border-[rgba(52,211,153,0.28)] rounded-2xl flex items-center gap-2.5 text-[13px] text-[#6ee7b7] animate-slideUp">
          <CheckCircle className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="max-w-[880px] mx-auto mb-5 p-3.5 bg-rose-500/10 border border-rose-500/25 rounded-2xl flex items-center gap-2.5 text-[13px] text-rose-300 animate-slideUp">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {!activeExam && !reviewSubmission ? (
        /* LIST VIEW MODE */
        <div className="relative max-w-[880px] mx-auto w-full pb-16 font-sans text-[#f5f5f7]">
          {/* Subtle top-right ambient mint glow */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-10 -right-12 w-[560px] h-[320px] rounded-full opacity-100"
            style={{
              background:
                'radial-gradient(closest-side, rgba(52,211,153,0.085), transparent 72%)',
            }}
          />

          <div className="relative z-10">
            {/* Header */}
            <header className="pt-1">
              <p className="text-[13px] font-semibold text-[#34d399]">
                Simulados e Provas Virtuais Disponíveis
              </p>
              <h1 className="text-[28px] sm:text-[30px] font-bold tracking-[-0.025em] leading-[1.15] text-[#f5f5f7] mt-1">
                Simulados
              </h1>
              <p className="text-[14.5px] text-[rgba(235,235,245,0.6)] mt-1.5 leading-relaxed max-w-[680px]">
                Faça simulados elaborados por seus professores de forma online. Obtenha nota em tempo real e verifique o gabarito comentado imediatamente ao submeter.
              </p>
            </header>

            {(() => {
              const pendingExams = availableExams.filter(isExamPending);
              const completedExams = availableExams.filter(isExamCompleted);

              const gradedSubmissions = mySubmissions.filter((sub) => {
                const exam = availableExams.find((ex) => ex.id === sub.mock_exam_id);
                const status = getExamSubmissionStatus(exam, sub);
                return !status.hasPendingWritten;
              });

              const normalizedScores = gradedSubmissions
                .map((sub) => {
                  const exam = availableExams.find((ex) => ex.id === sub.mock_exam_id);
                  return normalizeScoreTo10(sub, exam);
                })
                .filter((v): v is number => v !== null);
              const avgNumeric =
                normalizedScores.length > 0
                  ? normalizedScores.reduce((a, b) => a + b, 0) / normalizedScores.length
                  : null;
              const avgDisplay =
                avgNumeric !== null
                  ? avgNumeric.toFixed(1).replace('.', ',')
                  : mySubmissions.length > 0
                    ? '—'
                    : '0,0';
              const avgPct =
                avgNumeric !== null ? Math.min(100, Math.max(0, (avgNumeric / 10) * 100)) : 0;

              return (
                <>
                  {/* 2 Quick Stat Cards (also switch tabs cleanly) */}
                  <div className="grid grid-cols-2 gap-3 mt-6">
                    <button
                      type="button"
                      onClick={() => setSimuladosSubTab('pendentes')}
                      className={`text-left p-4 sm:p-[18px] rounded-[20px] backdrop-blur-[14px] border transition-all cursor-pointer flex items-center gap-3.5 ${
                        simuladosSubTab === 'pendentes'
                          ? 'bg-white/[0.065] border-[rgba(52,211,153,0.34)]'
                          : 'bg-white/[0.045] hover:bg-white/[0.06] border-white/[0.08]'
                      }`}
                    >
                      <div className="w-[38px] h-[38px] rounded-full bg-[rgba(52,211,153,0.14)] text-[#34d399] flex items-center justify-center shrink-0">
                        <ClipboardList className="w-[18px] h-[18px] stroke-[2]" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-[24px] font-bold tracking-[-0.02em] leading-none text-[#f5f5f7] tabular-nums">
                          {isLoading && availableExams.length === 0 ? (
                            <Loader2 className="w-5 h-5 animate-spin text-[#34d399]" />
                          ) : (
                            pendingExams.length
                          )}
                        </div>
                        <div className="text-[12.5px] text-[rgba(235,235,245,0.6)] mt-1 truncate">
                          Disponíveis para realizar
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setSimuladosSubTab('realizados')}
                      className={`text-left p-4 sm:p-[18px] rounded-[20px] backdrop-blur-[14px] border transition-all cursor-pointer flex items-center gap-3.5 ${
                        simuladosSubTab === 'realizados'
                          ? 'bg-white/[0.065] border-[rgba(52,211,153,0.34)]'
                          : 'bg-white/[0.045] hover:bg-white/[0.06] border-white/[0.08]'
                      }`}
                    >
                      <div
                        className={`w-[38px] h-[38px] rounded-full flex items-center justify-center shrink-0 ${
                          simuladosSubTab === 'realizados'
                            ? 'bg-[rgba(52,211,153,0.14)] text-[#34d399]'
                            : 'bg-white/[0.07] text-[rgba(235,235,245,0.75)]'
                        }`}
                      >
                        <Check className="w-[18px] h-[18px] stroke-[2.2]" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-[24px] font-bold tracking-[-0.02em] leading-none text-[#f5f5f7] tabular-nums">
                          {isLoading && availableExams.length === 0 ? (
                            <Loader2 className="w-5 h-5 animate-spin text-[#34d399]" />
                          ) : (
                            completedExams.length
                          )}
                        </div>
                        <div className="text-[12.5px] text-[rgba(235,235,245,0.6)] mt-1 truncate">
                          Meus simulados concluídos
                        </div>
                      </div>
                    </button>
                  </div>

                  {/* Active Tab Section */}
                  <div className="flex items-center justify-between mt-7 mb-2.5 px-1">
                    <h2 className="text-[13px] font-semibold text-[rgba(235,235,245,0.6)]">
                      {simuladosSubTab === 'pendentes'
                        ? 'Disponíveis para realizar'
                        : 'Meus simulados concluídos'}
                    </h2>
                    <div className="inline-flex items-center p-[2.5px] bg-white/[0.055] rounded-full gap-0.5">
                      <button
                        type="button"
                        onClick={() => setSimuladosSubTab('pendentes')}
                        className={`px-3 py-1 text-[11.5px] rounded-full transition-all cursor-pointer ${
                          simuladosSubTab === 'pendentes'
                            ? 'bg-white/[0.14] text-white font-semibold'
                            : 'text-[rgba(235,235,245,0.55)] hover:text-[#f5f5f7] font-medium'
                        }`}
                      >
                        Pendentes
                      </button>
                      <button
                        type="button"
                        onClick={() => setSimuladosSubTab('realizados')}
                        className={`px-3 py-1 text-[11.5px] rounded-full transition-all cursor-pointer ${
                          simuladosSubTab === 'realizados'
                            ? 'bg-white/[0.14] text-white font-semibold'
                            : 'text-[rgba(235,235,245,0.55)] hover:text-[#f5f5f7] font-medium'
                        }`}
                      >
                        Concluídos
                      </button>
                    </div>
                  </div>

                  {simuladosSubTab === 'pendentes' ? (
                    isLoading && availableExams.length === 0 ? (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {[1, 2].map((n) => (
                          <div
                            key={n}
                            className="p-5 rounded-[20px] bg-white/[0.045] border border-white/[0.08] animate-pulse space-y-3.5"
                          >
                            <div className="h-4 bg-white/[0.08] rounded-full w-1/3" />
                            <div className="h-5 bg-white/[0.09] rounded-lg w-3/4" />
                            <div className="h-3 bg-white/[0.06] rounded-lg w-1/2" />
                            <div className="h-9 bg-white/[0.07] rounded-full mt-3" />
                          </div>
                        ))}
                      </div>
                    ) : pendingExams.length === 0 ? (
                      <div className="rounded-[20px] bg-white/[0.045] border border-white/[0.08] backdrop-blur-[14px] py-12 px-6 text-center">
                        <div className="w-[52px] h-[52px] rounded-full bg-[rgba(52,211,153,0.14)] text-[#34d399] flex items-center justify-center mx-auto mb-3.5">
                          <Check className="w-6 h-6 stroke-[2.2]" />
                        </div>
                        <p className="text-[16px] font-semibold text-[#f5f5f7]">
                          Nenhum simulado pendente
                        </p>
                        <p className="text-[13.5px] text-[rgba(235,235,245,0.6)] mt-1 max-w-[360px] mx-auto leading-relaxed">
                          Nenhum simulado pendente de resposta neste momento. Excelente trabalho!
                        </p>
                        {completedExams.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setSimuladosSubTab('realizados')}
                            className="mt-4 h-[36px] px-4 rounded-full bg-[rgba(52,211,153,0.14)] hover:bg-[rgba(52,211,153,0.22)] text-[#3ee6a8] text-[13px] font-semibold transition-colors cursor-pointer"
                          >
                            Ver simulados concluídos
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {pendingExams.map((exam) => {
                          const isDeadlinePassed = exam.deadline
                            ? new Date(exam.deadline) < new Date()
                            : false;
                          const subForExam = mySubmissions.find((s) => s.mock_exam_id === exam.id);
                          const isResuming = subForExam?.telemetry?.is_unfinished === true;
                          const { settings, cleanDescription } = parseExamSettings(exam.description);
                          const isCont =
                            settings.mode === 'controlled' || settings.is_controlled === true;

                          return (
                            <article
                              key={exam.id}
                              className="p-5 rounded-[20px] bg-white/[0.045] hover:bg-white/[0.06] border border-white/[0.08] hover:border-[rgba(52,211,153,0.28)] backdrop-blur-[14px] transition-all flex flex-col justify-between gap-4"
                            >
                              <div className="space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span
                                    className={`inline-flex items-center gap-1.5 px-2.5 h-[22px] rounded-full text-[11px] font-semibold ${
                                      isResuming
                                        ? 'bg-amber-500/15 text-amber-300'
                                        : 'bg-[rgba(52,211,153,0.14)] text-[#34d399]'
                                    }`}
                                  >
                                    <span
                                      className={`w-1.5 h-1.5 rounded-full ${
                                        isResuming ? 'bg-amber-400' : 'bg-[#34d399]'
                                      }`}
                                    />
                                    {isResuming ? 'Em andamento' : 'Disponível'}
                                  </span>

                                  <div className="flex items-center gap-1.5">
                                    <span
                                      className={`text-[11px] font-medium px-2.5 h-[22px] inline-flex items-center rounded-full ${
                                        isCont
                                          ? 'bg-rose-500/15 text-rose-300'
                                          : 'bg-white/[0.07] text-[rgba(235,235,245,0.75)]'
                                      }`}
                                    >
                                      {isCont ? 'Controlado' : 'Ritmo Livre'}
                                    </span>
                                    {exam.subject && (
                                      <span className="text-[11px] font-semibold text-[#3ee6a8] bg-[rgba(52,211,153,0.12)] px-2.5 h-[22px] inline-flex items-center rounded-full">
                                        {exam.subject}
                                      </span>
                                    )}
                                  </div>
                                </div>

                                <div>
                                  <h3 className="text-[16px] font-semibold tracking-[-0.01em] text-[#f5f5f7] leading-snug">
                                    {exam.title}
                                  </h3>
                                  <p className="text-[13px] text-[rgba(235,235,245,0.6)] mt-1 line-clamp-2 leading-relaxed">
                                    {cleanDescription || 'Sem instruções específicas.'}
                                  </p>
                                </div>

                                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/[0.07] text-[12px] text-[rgba(235,235,245,0.5)]">
                                  {exam.deadline ? (
                                    <span className="inline-flex items-center gap-1.5 text-[rgba(235,235,245,0.72)]">
                                      <Clock className="w-3.5 h-3.5 text-[#34d399] shrink-0" />
                                      Prazo: {new Date(exam.deadline).toLocaleString('pt-BR')}
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1.5">
                                      <Clock className="w-3.5 h-3.5 shrink-0" />
                                      Sem prazo limite
                                    </span>
                                  )}
                                  <span>
                                    {exam.questions?.length || 0} questões · Prof.{' '}
                                    {exam.teacher_name || 'Docente'}
                                  </span>
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                {isDeadlinePassed && !isResuming ? (
                                  <>
                                    <span className="text-[12px] font-medium text-rose-300 bg-rose-500/12 px-3 h-[28px] inline-flex items-center rounded-full">
                                      Prazo expirado
                                    </span>
                                    <button
                                      disabled
                                      className="h-[36px] px-4 bg-white/[0.05] text-[rgba(235,235,245,0.35)] rounded-full text-[13px] font-semibold cursor-not-allowed"
                                    >
                                      Fechado
                                    </button>
                                  </>
                                ) : (
                                  <div className="flex items-center justify-end gap-2 w-full">
                                    {onStudyForExam && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          onStudyForExam(
                                            exam.title,
                                            cleanDescription ||
                                              exam.description ||
                                              'Assuntos do simulado'
                                          );
                                        }}
                                        className="h-[36px] px-3.5 rounded-full text-[12.5px] font-medium flex items-center gap-1.5 bg-white/[0.06] hover:bg-white/[0.1] text-[rgba(235,235,245,0.88)] transition-colors cursor-pointer"
                                        title="Estudar e revisar este conteúdo com o tutor IA"
                                      >
                                        <Sparkles className="w-3.5 h-3.5 text-[#34d399]" />
                                        <span>Estudar com IA</span>
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => handleStartExam(exam)}
                                      className={`h-[36px] px-4 rounded-full text-[13px] font-semibold flex items-center gap-1.5 cursor-pointer transition-all active:scale-[0.98] ${
                                        isResuming
                                          ? 'bg-amber-400 hover:bg-amber-300 text-neutral-950'
                                          : 'bg-[#34d399] hover:bg-[#3ee6a8] text-[#051a12]'
                                      }`}
                                    >
                                      <span>{isResuming ? 'Retomar' : 'Iniciar simulado'}</span>
                                      <ArrowRight className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                )}
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    )
                  ) : isLoading && availableExams.length === 0 ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {[1, 2].map((n) => (
                        <div
                          key={n}
                          className="p-5 rounded-[20px] bg-white/[0.045] border border-white/[0.08] animate-pulse space-y-3.5"
                        >
                          <div className="h-4 bg-white/[0.08] rounded-full w-1/3" />
                          <div className="h-5 bg-white/[0.09] rounded-lg w-3/4" />
                          <div className="h-3 bg-white/[0.06] rounded-lg w-1/2" />
                          <div className="h-9 bg-white/[0.07] rounded-full mt-3" />
                        </div>
                      ))}
                    </div>
                  ) : completedExams.length === 0 ? (
                    <div className="rounded-[20px] bg-white/[0.045] border border-white/[0.08] backdrop-blur-[14px] py-12 px-6 text-center">
                      <div className="w-[52px] h-[52px] rounded-full bg-white/[0.07] text-[rgba(235,235,245,0.65)] flex items-center justify-center mx-auto mb-3.5">
                        <Trophy className="w-6 h-6" />
                      </div>
                      <p className="text-[16px] font-semibold text-[#f5f5f7]">
                        Nenhum simulado concluído ainda
                      </p>
                      <p className="text-[13.5px] text-[rgba(235,235,245,0.6)] mt-1 max-w-[360px] mx-auto leading-relaxed">
                        Os simulados que você realizar aparecerão aqui com suas notas e gabaritos.
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {completedExams.map((exam) => {
                        const submission = mySubmissions.find(
                          (sub) => sub.mock_exam_id === exam.id
                        )!;
                        const status = getExamSubmissionStatus(exam, submission);
                        const { settings, cleanDescription } = parseExamSettings(exam.description);

                        return (
                          <article
                            key={exam.id}
                            className="p-5 rounded-[20px] bg-white/[0.045] hover:bg-white/[0.06] border border-white/[0.08] backdrop-blur-[14px] transition-all flex flex-col justify-between gap-4"
                          >
                            <div className="space-y-2.5">
                              <div className="flex items-start justify-between gap-3">
                                <span
                                  className={`text-[11px] font-semibold px-2.5 h-[22px] inline-flex items-center rounded-full ${
                                    status.hasPendingWritten
                                      ? 'bg-amber-500/15 text-amber-300'
                                      : 'bg-[rgba(52,211,153,0.14)] text-[#34d399]'
                                  }`}
                                >
                                  {status.hasPendingWritten ? 'Correção pendente' : 'Concluído'}
                                </span>

                                {(() => {
                                  const score10 = normalizeScoreTo10(submission, exam);
                                  const showRawPts = !status.hasPendingWritten && Math.abs(status.totalExamPoints - 10) > 0.05;
                                  return (
                                    <div className="text-right shrink-0">
                                      <div
                                        className={`text-[18px] font-bold leading-none tabular-nums ${
                                          status.hasPendingWritten
                                            ? 'text-amber-300'
                                            : score10 !== null && score10 >= 7
                                              ? 'text-[#34d399]'
                                              : score10 !== null && score10 >= 5
                                                ? 'text-amber-300'
                                                : 'text-rose-400'
                                        }`}
                                      >
                                        {status.hasPendingWritten ? (
                                          <>
                                            {status.isPurelyWritten
                                              ? '—'
                                              : `${status.objectiveEarned.toFixed(1).replace('.', ',')}*`}
                                            <span className="text-[12px] font-medium text-[rgba(235,235,245,0.45)]">
                                              {' '}
                                              / {status.totalExamPoints.toFixed(1).replace('.', ',')} pts
                                            </span>
                                          </>
                                        ) : (
                                          <>
                                            {score10 !== null ? formatScorePtBR(score10) : '—'}
                                            <span className="text-[12px] font-medium text-[rgba(235,235,245,0.45)]">
                                              {' '}
                                              / 10
                                            </span>
                                          </>
                                        )}
                                      </div>
                                      <span className="text-[10.5px] text-[rgba(235,235,245,0.45)] block mt-0.5 tabular-nums">
                                        {status.hasPendingWritten
                                          ? status.isPurelyWritten
                                            ? 'Aguardando nota'
                                            : 'Nota parcial'
                                          : showRawPts
                                            ? `${formatScorePtBR(Number(submission.score) || 0)} de ${Number.isInteger(status.totalExamPoints) ? status.totalExamPoints : formatScorePtBR(status.totalExamPoints)} pts`
                                            : 'Nota (0 a 10)'}
                                      </span>
                                    </div>
                                  );
                                })()}
                              </div>

                              <div>
                                <h3 className="text-[15.5px] font-semibold text-[#f5f5f7] leading-snug">
                                  {exam.title}
                                </h3>
                                <p className="text-[12.5px] text-[rgba(235,235,245,0.55)] mt-1 line-clamp-1">
                                  {cleanDescription || 'Sem instruções específicas.'}
                                </p>
                              </div>

                              <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-white/[0.06] text-[12px] text-[rgba(235,235,245,0.5)]">
                                {status.hasPendingWritten ? (
                                  <span className="text-amber-300/90 font-medium truncate">
                                    {status.isPurelyWritten
                                      ? 'Aguardando correção manual'
                                      : `${status.objectiveCorrectCount} obj. · ${status.pendingWrittenCount} disc. pendente(s)`}
                                  </span>
                                ) : (
                                  <span className="tabular-nums">
                                    {submission.correct_count} de {submission.total_questions} acertos
                                  </span>
                                )}
                                <span className="tabular-nums shrink-0">
                                  {new Date(submission.submitted_at).toLocaleDateString('pt-BR')}
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center justify-end gap-2">
                              {settings.is_controlled === false && (
                                <button
                                  type="button"
                                  onClick={() => handleStartExam(exam)}
                                  className="h-[34px] px-3.5 bg-white/[0.06] hover:bg-white/[0.11] text-[#f5f5f7] rounded-full text-[12.5px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors"
                                >
                                  <ArrowRightLeft className="w-3.5 h-3.5" />
                                  <span>Refazer</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleOpenSubmissionReview(exam, submission)}
                                className="h-[34px] px-4 bg-[rgba(52,211,153,0.14)] hover:bg-[rgba(52,211,153,0.22)] text-[#3ee6a8] rounded-full text-[12.5px] font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>Ver gabarito</span>
                              </button>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}

                  {/* Section: Sua performance geral */}
                  <h2 className="text-[13px] font-semibold text-[rgba(235,235,245,0.6)] mt-7 mb-2.5 ml-1">
                    Sua performance geral
                  </h2>
                  <section className="rounded-[20px] bg-white/[0.045] border border-white/[0.08] backdrop-blur-[14px] p-5">
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <span className="text-[12.5px] text-[rgba(235,235,245,0.6)] block">
                          Simulados feitos
                        </span>
                        <div className="text-[28px] font-bold tracking-[-0.025em] leading-[1.15] text-[#f5f5f7] mt-1 tabular-nums">
                          {mySubmissions.length}
                        </div>
                      </div>
                      <div>
                        <span className="text-[12.5px] text-[rgba(235,235,245,0.6)] block">
                          Média de nota
                        </span>
                        <div className="text-[28px] font-bold tracking-[-0.025em] leading-[1.15] text-[#f5f5f7] mt-1 tabular-nums">
                          {avgDisplay}
                          <span className="text-[14px] font-medium text-[rgba(235,235,245,0.42)] ml-1">
                            de 10
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="w-full h-[6px] rounded-full bg-white/[0.09] overflow-hidden mt-4">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#25b84e] to-[#34d399] transition-all duration-500"
                        style={{ width: `${avgPct}%` }}
                      />
                    </div>

                    <p className="text-[12.5px] text-[rgba(235,235,245,0.45)] mt-2.5">
                      {gradedSubmissions.length > 0
                        ? `Baseado em ${gradedSubmissions.length} ${
                            gradedSubmissions.length === 1
                              ? 'simulado corrigido'
                              : 'simulados corrigidos'
                          }.`
                        : 'Continue realizando simulados para acompanhar sua evolução.'}
                    </p>
                  </section>

                  {/* Section: Histórico (iOS grouped list) */}
                  <h2 className="text-[13px] font-semibold text-[rgba(235,235,245,0.6)] mt-7 mb-2.5 ml-1">
                    Histórico
                  </h2>
                  <section className="rounded-[20px] bg-white/[0.045] border border-white/[0.08] backdrop-blur-[14px] overflow-hidden">
                    {mySubmissions.length === 0 ? (
                      <div className="py-8 px-5 text-center text-[13.5px] text-[rgba(235,235,245,0.5)]">
                        Nenhuma atividade de simulado submetida ainda.
                      </div>
                    ) : (
                      mySubmissions.map((sub) => {
                        const exam = availableExams.find((ex) => ex.id === sub.mock_exam_id);
                        const examName = exam?.title || 'Simulado';
                        const status = getExamSubmissionStatus(exam, sub);
                        const canOpen = Boolean(exam);

                        return (
                          <button
                            key={sub.id}
                            type="button"
                            disabled={!canOpen}
                            onClick={() => exam && handleOpenSubmissionReview(exam, sub)}
                            className="w-full relative flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-white/[0.04] transition-colors cursor-pointer disabled:cursor-default disabled:hover:bg-transparent before:content-[''] before:absolute before:top-0 before:left-[65px] before:right-0 before:h-px before:bg-white/[0.07] first:before:hidden"
                          >
                            <div
                              className={`w-[36px] h-[36px] rounded-full flex items-center justify-center shrink-0 ${
                                status.hasPendingWritten
                                  ? 'bg-amber-500/15 text-amber-300'
                                  : 'bg-[rgba(52,211,153,0.14)] text-[#34d399]'
                              }`}
                            >
                              {status.hasPendingWritten ? (
                                <Clock className="w-[17px] h-[17px] stroke-[2]" />
                              ) : (
                                <Check className="w-[17px] h-[17px] stroke-[2.2]" />
                              )}
                            </div>

                            <div className="flex-1 min-w-0">
                              <div className="text-[14.5px] font-medium text-[#f5f5f7] truncate">
                                {examName}
                              </div>
                              <div className="text-[12.5px] text-[rgba(235,235,245,0.5)] mt-0.5 truncate tabular-nums">
                                {status.hasPendingWritten
                                  ? 'Aguardando correção manual'
                                  : 'Gabarito comentado disponível'}{' '}
                                · {new Date(sub.submitted_at).toLocaleDateString('pt-BR')}
                              </div>
                            </div>

                            {(() => {
                              const pillScore10 = normalizeScoreTo10(sub, exam);
                              const pillColor = status.hasPendingWritten
                                ? 'bg-amber-500/15 text-amber-300'
                                : pillScore10 !== null && pillScore10 >= 7
                                  ? 'bg-[rgba(52,211,153,0.14)] text-[#34d399]'
                                  : pillScore10 !== null && pillScore10 >= 5
                                    ? 'bg-amber-500/15 text-amber-300'
                                    : 'bg-rose-500/15 text-rose-400';
                              return (
                                <span
                                  className={`px-2.5 h-[24px] inline-flex items-center rounded-full text-[11.5px] font-semibold shrink-0 tabular-nums ${pillColor}`}
                                >
                                  {status.hasPendingWritten
                                    ? status.isPurelyWritten
                                      ? 'Pendente'
                                      : `${status.objectiveEarned.toFixed(1).replace('.', ',')}* pts`
                                    : pillScore10 !== null
                                      ? `${formatScorePtBR(pillScore10)}/10`
                                      : '—'}
                                </span>
                              );
                            })()}

                            {canOpen && (
                              <ChevronRight className="w-4 h-4 text-[rgba(235,235,245,0.3)] shrink-0" />
                            )}
                          </button>
                        );
                      })
                    )}
                  </section>
                </>
              );
            })()}
          </div>
        </div>
      ) : activeExam ? (
        /* ACTIVE EXAM INTERACTIVE FORM TAKING MODE */
        <div 
          className="fixed inset-0 z-[9999] bg-neutral-950 overflow-y-auto p-4 md:p-8 select-none exam-taker-workspace"
          onDragStart={(e) => {
            e.preventDefault();
          }}
          onCopy={(e) => {
            const target = e.target as HTMLElement;
            if (target?.tagName !== 'TEXTAREA' && target?.tagName !== 'INPUT') {
              e.preventDefault();
              setBlockedActionToast("Seleção e cópia de texto bloqueadas durante a prova.");
              setTimeout(() => setBlockedActionToast(null), 2500);
            }
          }}
          onContextMenu={(e) => {
            const target = e.target as HTMLElement;
            if (target?.tagName !== 'TEXTAREA' && target?.tagName !== 'INPUT') {
              e.preventDefault();
              setBlockedActionToast("Menu de contexto desativado na prova.");
              setTimeout(() => setBlockedActionToast(null), 2500);
            }
          }}
        >
          {/* Inject style tag to disable standard print layout and text selection */}
          <style>{`
            @media print {
              body {
                display: none !important;
              }
            }
            body, html, .exam-taker-workspace, .exam-taker-workspace * {
              -webkit-user-select: none !important;
              -moz-user-select: none !important;
              -ms-user-select: none !important;
              user-select: none !important;
              -webkit-touch-callout: none !important;
            }
            ::selection, *::selection {
              background: transparent !important;
              color: inherit !important;
            }
            ::-moz-selection, *::-moz-selection {
              background: transparent !important;
              color: inherit !important;
            }
            textarea, input[type="text"] {
              -webkit-user-select: text !important;
              -moz-user-select: text !important;
              -ms-user-select: text !important;
              user-select: text !important;
            }
          `}</style>

          {/* TOAST FOR BLOCKED ACTIONS (Ctrl+C, Ctrl+A, Right Click, DevTools) */}
          {blockedActionToast && (
            <div className="fixed top-6 right-6 z-[10003] bg-red-950/95 border border-red-500/60 text-red-200 px-4 py-3 rounded-2xl text-xs font-bold shadow-2xl backdrop-blur-md flex items-center gap-2.5 animate-slideIn">
              <ShieldAlert className="w-4 h-4 text-red-400 shrink-0 animate-pulse" />
              <span>{blockedActionToast}</span>
            </div>
          )}

          {/* INFRACTION MODAL (Tab Switch / Blur / Exit Fullscreen Warning) */}
          {infractionModal?.isOpen && (
            <div className="fixed inset-0 z-[10002] bg-black/90 backdrop-blur-md flex items-center justify-center p-4 animate-fadeIn">
              <div className="bg-neutral-950 border border-red-500/50 rounded-3xl p-6 sm:p-8 max-w-md w-full text-center space-y-5 shadow-2xl shadow-red-950/50 animate-scaleUp">
                <div className="w-16 h-16 bg-red-500/10 text-red-500 rounded-full flex items-center justify-center mx-auto border border-red-500/30">
                  <AlertTriangle className="w-8 h-8 animate-pulse" />
                </div>
                <div className="space-y-2">
                  <span className="px-3 py-1 bg-red-500/20 text-red-300 border border-red-500/40 font-mono font-bold text-xs rounded-full inline-block">
                    Infração #{infractionModal.count} de 3
                  </span>
                  <h3 className="text-xl font-bold text-neutral-100 font-display">Saída da Prova Detectada</h3>
                  <p className="text-xs text-neutral-300 leading-relaxed">
                    {infractionModal.reason}
                  </p>
                </div>
                <div className="p-3.5 bg-neutral-900/80 border border-neutral-800 rounded-2xl text-left space-y-1">
                  <p className="text-[11px] text-amber-400 font-bold flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                    <span>Atenção: Limite de 3 infrações</span>
                  </p>
                  <p className="text-[10.5px] text-neutral-400 leading-relaxed">
                    Ao atingir 3 infrações, a sua prova será finalizada automaticamente e entregue ao professor com registro de cola.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setInfractionModal(null);
                    requestFullscreen();
                  }}
                  className="w-full py-3 bg-red-500 hover:bg-red-400 text-neutral-950 font-extrabold rounded-xl text-xs cursor-pointer transition-all active:scale-95 shadow-lg shadow-red-500/20"
                >
                  Estou ciente e vou retornar à prova
                </button>
              </div>
            </div>
          )}

          {/* WARNING OVERLAY IF NOT FULLSCREEN */}
          {!isFullscreen && (
            <div className="fixed inset-0 z-[10000] bg-neutral-950/85 backdrop-blur-xl flex items-center justify-center p-4">
              <div className="bg-neutral-900 border border-red-500/30 rounded-3xl p-8 max-w-lg w-full text-center space-y-6 shadow-2xl animate-scaleUp">
                <div className="w-16 h-16 bg-red-500/10 text-red-500 rounded-full flex items-center justify-center mx-auto border border-red-500/20">
                  <ShieldAlert className="w-8 h-8 animate-pulse" />
                </div>
                <div className="space-y-2">
                  <h3 className="text-xl font-bold text-neutral-100 font-display">Tela Cheia Obrigatória</h3>
                  <p className="text-amber-400 text-xs font-semibold">
                    Este simulado é controlado e exige o modo de tela cheia ativo.
                  </p>
                </div>
                <p className="text-neutral-400 text-xs leading-relaxed">
                  Por favor, deixe em tela cheia novamente e continue a fazer seu simulado, sem consulta à web. Saídas de tela são registradas na auditoria.
                </p>
                <button
                  onClick={requestFullscreen}
                  className="w-full py-3 bg-emerald-500 hover:bg-emerald-400 text-neutral-950 rounded-xl text-xs font-extrabold cursor-pointer transition-all flex items-center justify-center gap-2 shadow-lg"
                >
                  <Monitor className="w-4 h-4" />
                  <span>Retornar para Tela Cheia</span>
                </button>
              </div>
            </div>
          )}

          {/* ACTIVE EXAM INNER CONTAINER (Blurred if not fullscreen) */}
          <div className={`max-w-6xl mx-auto space-y-6 ${!isFullscreen ? 'blur-md pointer-events-none' : ''}`}>
            
            {/* Top Exam Header */}
            <div className="p-5 sm:p-6 rounded-3xl bg-neutral-950/80 border border-neutral-900/90 backdrop-blur-md flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 shadow-xl">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className="px-2.5 py-0.5 bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[10px] font-mono uppercase font-bold rounded-full">
                    {activeExam.subject || 'Simulado'}
                  </span>
                  <span className="text-[10px] text-neutral-500 font-mono">
                    {activeExam.questions?.length || 0} Questões • {activeExam.total_points || 10} pts
                  </span>
                </div>
                <h2 className="text-base sm:text-xl font-bold text-neutral-100 font-display line-clamp-1">
                  {activeExam.title}
                </h2>
                <p className="text-xs text-neutral-400 font-sans mt-0.5">
                  {activeExam.teacher_name ? `Prof. ${activeExam.teacher_name}` : ''} {studentClass ? `· Turma ${studentClass}` : ''}
                </p>
              </div>
              
              <div className="flex items-center gap-3 flex-wrap self-stretch sm:self-auto justify-between sm:justify-end">
                {/* Visual Anti-Cheat Infractions Counter Badge */}
                {(() => {
                  const isCont = parseExamSettings(activeExam.description).settings.is_controlled === true;
                  if (!isCont) return null;
                  const switches = telemetry.tabSwitches || 0;
                  return (
                    <div className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border text-xs font-mono font-bold shadow-sm transition-all ${
                      switches === 0
                        ? 'bg-neutral-900/90 text-emerald-400 border-emerald-500/30'
                        : switches === 1
                        ? 'bg-amber-500/15 text-amber-300 border-amber-500/50 animate-pulse'
                        : 'bg-red-500/20 text-red-300 border-red-500/70 animate-bounce'
                    }`}>
                      <ShieldAlert className={`w-4 h-4 ${switches > 0 ? 'text-red-400' : 'text-emerald-400'}`} />
                      <span>
                        {switches === 0 ? 'Anticola: 0/3 infrações' : `Tentativas de cola: ${switches}/3`}
                      </span>
                    </div>
                  );
                })()}

                {/* Timer pill */}
                {remainingSeconds !== -1 && (
                  <div className="flex items-center gap-2 bg-neutral-900/90 border border-neutral-800 rounded-full px-3.5 py-1.5 shrink-0 shadow-inner">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    <span className="text-xs font-mono font-bold text-neutral-200">
                      {showTimer ? (() => {
                        const seconds = remainingSeconds;
                        const h = Math.floor(seconds / 3600);
                        const m = Math.floor((seconds % 3600) / 60);
                        const s = seconds % 60;
                        const pad = (n: number) => n.toString().padStart(2, '0');
                        return (h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`) + ' restantes';
                      })() : "••:•• restantes"}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowTimer(!showTimer)}
                      className="text-neutral-500 hover:text-neutral-300 p-0.5 transition-colors cursor-pointer ml-1"
                      title={showTimer ? "Ocultar Cronômetro" : "Mostrar Cronômetro"}
                    >
                      {showTimer ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm("Deseja sair do simulado agora? Sua prova será entregue com as respostas já marcadas.")) {
                      handleAbandonSubmit();
                    }
                  }}
                  className="px-3.5 py-1.5 bg-neutral-900 hover:bg-neutral-850 border border-neutral-800 hover:text-red-400 text-neutral-400 rounded-xl text-xs font-semibold cursor-pointer transition-all"
                  title="Sair da prova"
                >
                  Sair
                </button>
              </div>
            </div>

            {/* Two-Column Exam Workspace */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              
              {/* Left Column: Progress Bar & Active Question Card */}
              <div className="lg:col-span-8 space-y-4">
                
                {/* Progress bar visualizer */}
                <div className="space-y-2">
                  <div className="flex justify-between items-center text-xs">
                    <span className="font-bold text-neutral-200">Questão {examProgressIndex + 1} de {activeExam.questions.length}</span>
                    <span className="text-neutral-400 font-mono">
                      {Math.round(((Object.values(studentAnswers).filter(a => a !== undefined && String(a).trim() !== '').length) / activeExam.questions.length) * 100)}% concluído
                    </span>
                  </div>
                  <div className="w-full bg-neutral-900 rounded-full h-1.5 overflow-hidden">
                    <div 
                      className="bg-emerald-400 h-full rounded-full transition-all duration-300" 
                      style={{ width: `${((examProgressIndex + 1) / activeExam.questions.length) * 100}%` }}
                    />
                  </div>
                </div>

                {/* Question Container */}
                {(() => {
                  const currentQ = activeExam.questions[examProgressIndex];
                  if (!currentQ) return null;
                  const currentAnswer = studentAnswers[currentQ.id];
                  const isMarked = markedForReview[currentQ.id] === true;

                  return (
                    <div className="p-6 sm:p-8 rounded-3xl bg-neutral-950/80 border border-neutral-900/90 backdrop-blur-md space-y-6 shadow-xl animate-fadeIn">
                      
                      {/* Question Top Row: Question Type badge & Mark for Review toggle */}
                      <div className="flex items-center justify-between gap-3 flex-wrap">
                        <div className="flex items-center gap-2">
                          <span className="px-3 py-1 bg-neutral-900 text-neutral-300 border border-neutral-800 font-semibold text-xs rounded-xl font-mono">
                            Pergunta {examProgressIndex + 1} · {currentQ.type === 'multiple' ? 'Múltipla escolha' : 'Discursiva'}
                          </span>
                          {currentQ.isEnem && (
                            <span className="px-2.5 py-1 bg-amber-500/10 text-amber-400 border border-amber-500/20 font-extrabold font-mono text-[10px] rounded-xl flex items-center gap-1 animate-pulse">
                              ENEM {currentQ.enemYear || ""}
                            </span>
                          )}
                        </div>

                        {/* Mark for Review Button */}
                        <button
                          type="button"
                          onClick={() => toggleMarkForReview(currentQ.id)}
                          className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 border transition-all cursor-pointer ${
                            isMarked
                              ? 'bg-amber-500/15 text-amber-300 border-amber-500/50 shadow-sm shadow-amber-500/10'
                              : 'bg-neutral-900/70 text-neutral-400 border-neutral-800 hover:text-amber-300 hover:border-amber-500/30'
                          }`}
                        >
                          <Flag className={`w-3.5 h-3.5 ${isMarked ? 'fill-amber-400 text-amber-400' : ''}`} />
                          <span>{isMarked ? 'Marcada para revisão' : 'Marcar para revisão'}</span>
                        </button>
                      </div>

                      {/* Question text */}
                      <h3 className="text-base sm:text-lg font-bold text-neutral-100 leading-relaxed font-sans max-w-full whitespace-pre-wrap">
                        {currentQ.text}
                      </h3>

                      {/* Question illustrations */}
                      {currentQ.imageUrls && currentQ.imageUrls.length > 0 ? (
                        <div className="grid grid-cols-2 gap-2 mt-2 w-full max-w-lg mx-auto">
                          {currentQ.imageUrls.map((img, imgIdx) => (
                            <div 
                              key={imgIdx} 
                              className="rounded-xl overflow-hidden border border-neutral-900 aspect-video bg-neutral-950 flex items-center justify-center cursor-zoom-in group relative"
                              onClick={() => window.dispatchEvent(new CustomEvent('wsm-open-image-fullscreen', { detail: img }))}
                              title="Clique para ampliar"
                            >
                              <img src={img} alt={`Imagem ${imgIdx+1}`} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" referrerPolicy="no-referrer" />
                              <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                                <span className="text-[10px] font-bold text-white bg-black/60 px-1.5 py-0.5 rounded">Ampliar</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : currentQ.imageUrl ? (
                        <div 
                          className="rounded-2xl border border-neutral-900 overflow-hidden bg-neutral-950 p-2 max-h-72 w-fit mx-auto cursor-zoom-in group relative"
                          onClick={() => window.dispatchEvent(new CustomEvent('wsm-open-image-fullscreen', { detail: currentQ.imageUrl }))}
                          title="Clique para ampliar"
                        >
                          <img src={currentQ.imageUrl} alt="Ilustração da pergunta" className="max-h-64 object-contain group-hover:scale-[1.02] transition-transform duration-300" referrerPolicy="no-referrer" />
                          <div className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center rounded-2xl">
                            <span className="text-xs font-bold text-white bg-black/60 px-2 py-1 rounded-lg">Ampliar</span>
                          </div>
                        </div>
                      ) : null}

                      {/* Multiple choice rendering options as elegant button selectors */}
                      {currentQ.type === 'multiple' && currentQ.options && (
                        <div className="space-y-3 pt-2">
                          {currentQ.options.map((option, choiceIdx) => {
                            const isSelected = currentAnswer !== undefined && Number(currentAnswer) === choiceIdx;
                            return (
                              <button
                                key={choiceIdx}
                                type="button"
                                onClick={() => handleAnswerChange(currentQ.id, choiceIdx)}
                                className={`w-full p-4 border rounded-2xl text-left text-xs sm:text-sm font-medium flex items-center justify-between gap-4 transition-all cursor-pointer ${
                                  isSelected
                                    ? 'bg-emerald-500/5 text-emerald-300 border-emerald-500/60 shadow-sm ring-1 ring-emerald-500/30'
                                    : 'bg-neutral-900/40 border-neutral-850/80 text-neutral-300 hover:bg-neutral-900 hover:border-neutral-750'
                                }`}
                              >
                                <span className="flex-1 leading-relaxed whitespace-pre-wrap">
                                  <strong className="font-bold text-neutral-200 mr-2">{String.fromCharCode(65 + choiceIdx)})</strong>
                                  {option}
                                </span>
                                <div className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 transition-all ${
                                  isSelected 
                                    ? 'bg-emerald-400 border-emerald-400 text-neutral-950' 
                                    : 'bg-transparent border-neutral-700'
                                }`}>
                                  {isSelected && <Check className="w-3 h-3 stroke-[3.5]" />}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {/* Written text answer box */}
                      {currentQ.type === 'written' && (
                        <div className="space-y-2 pt-2">
                          <label className="block text-[10px] uppercase font-bold tracking-wider text-neutral-500 mb-1">
                            Escreva abaixo sua resposta de forma clara e objetiva:
                          </label>
                          <textarea
                            placeholder="Redija aqui sua resposta discursiva..."
                            rows={5}
                            value={currentAnswer !== undefined ? String(currentAnswer) : ''}
                            onChange={(e) => handleAnswerChange(currentQ.id, e.target.value)}
                            className="w-full px-4 py-3 bg-neutral-950 border border-neutral-850 focus:border-emerald-500/50 rounded-2xl text-xs text-neutral-200 outline-none placeholder-neutral-655 resize-none leading-relaxed"
                          />
                        </div>
                      )}

                      {/* Navigation buttons inside question card */}
                      <div className="flex justify-between items-center pt-6 border-t border-neutral-900">
                        <button
                          type="button"
                          onClick={() => changeQuestion(Math.max(0, examProgressIndex - 1))}
                          disabled={examProgressIndex === 0}
                          className="px-5 py-2.5 bg-neutral-900 hover:bg-neutral-850 disabled:opacity-30 disabled:pointer-events-none text-neutral-300 border border-neutral-800 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5"
                        >
                          <span>← Anterior</span>
                        </button>

                        {examProgressIndex < activeExam.questions.length - 1 ? (
                          <button
                            type="button"
                            onClick={() => changeQuestion(examProgressIndex + 1)}
                            className="px-6 py-2.5 bg-neutral-100 hover:bg-white text-neutral-950 font-extrabold rounded-xl text-xs flex items-center gap-1.5 transition-all cursor-pointer shadow-md hover:scale-[1.02] active:scale-[0.98]"
                          >
                            <span>Próxima →</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={handleSubmitExam}
                            disabled={submitting}
                            className="px-6 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-neutral-950 font-black rounded-xl text-xs flex items-center gap-1.5 transition-all cursor-pointer shadow-lg shadow-emerald-500/20 hover:scale-[1.02] active:scale-[0.98]"
                          >
                            <CheckCircle className="w-4 h-4" />
                            <span>{submitting ? "Enviando..." : "Finalizar Prova"}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Right Column: Questions Grid Card & Submit Action */}
              <div className="lg:col-span-4 space-y-4">
                <div className="bg-neutral-950/80 border border-neutral-900/90 rounded-3xl p-5 sm:p-6 space-y-6 shadow-xl backdrop-blur-md sticky top-6">
                  
                  {/* Card Header */}
                  <div>
                    <h4 className="text-sm font-bold text-neutral-100 font-display">Questões</h4>
                    <p className="text-[11px] text-neutral-400 mt-0.5">Clique em um número pra ir direto pra ele</p>
                  </div>

                  {/* Question Grid Tiles */}
                  <div className="grid grid-cols-5 gap-2 max-h-[320px] overflow-y-auto p-1 scrollbar-thin scrollbar-thumb-neutral-800 scrollbar-track-transparent">
                    {activeExam.questions.map((q, idx) => {
                      const isCurrent = idx === examProgressIndex;
                      const isAnswered = studentAnswers[q.id] !== undefined && String(studentAnswers[q.id]).trim() !== '';
                      const isMarked = markedForReview[q.id] === true;

                      return (
                        <button
                          key={q.id || idx}
                          type="button"
                          onClick={() => changeQuestion(idx)}
                          className={`h-11 rounded-xl text-xs font-bold transition-all relative flex items-center justify-center cursor-pointer border ${
                            isCurrent
                              ? 'border-white bg-neutral-800/90 text-white ring-2 ring-white/30 shadow-md font-extrabold scale-[1.03]'
                              : isAnswered
                                ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 hover:border-emerald-400'
                                : 'border-neutral-800/90 bg-neutral-900/40 text-neutral-500 hover:border-neutral-700 hover:text-neutral-300'
                          }`}
                          title={`Questão ${idx + 1}: ${isAnswered ? 'Respondida' : 'Não respondida'}${isMarked ? ' (Marcada para revisão)' : ''}`}
                        >
                          <span>{idx + 1}</span>
                          {isMarked && (
                            <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-amber-400 rounded-full ring-2 ring-neutral-950 shadow-sm" />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {/* Legend */}
                  <div className="space-y-2 pt-2 border-t border-neutral-900/80 text-[11px] text-neutral-400">
                    <div className="flex items-center gap-2.5">
                      <span className="w-3.5 h-3.5 rounded border border-emerald-500/70 bg-emerald-500/10 shrink-0" />
                      <span>Respondida</span>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <span className="w-3.5 h-3.5 rounded border-2 border-white bg-neutral-800 shrink-0" />
                      <span>Questão atual</span>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <span className="w-3.5 h-3.5 rounded border border-neutral-800 bg-neutral-900 relative shrink-0 flex items-center justify-center">
                        <span className="w-2 h-2 rounded-full bg-amber-400" />
                      </span>
                      <span>Marcada p/ revisão</span>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <span className="w-3.5 h-3.5 rounded border border-neutral-800 bg-neutral-900 shrink-0" />
                      <span>Não respondida</span>
                    </div>
                  </div>

                  {/* Submit Exam Button */}
                  <button
                    type="button"
                    onClick={handleSubmitExam}
                    disabled={submitting}
                    className="w-full py-3.5 bg-emerald-400 hover:bg-emerald-300 active:scale-[0.98] text-neutral-950 font-black rounded-2xl text-xs transition-all shadow-lg shadow-emerald-500/20 cursor-pointer flex items-center justify-center gap-2"
                  >
                    <CheckCircle className="w-4 h-4" />
                    <span>{submitting ? "Enviando prova..." : "Enviar prova"}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* DETAILED REVIEW MODE (GABARITO COMENTADO IMMEDIATELY SHOWN) */
        <div className="max-w-3xl mx-auto space-y-6 animate-fadeIn">
          <div className="p-5 rounded-3xl bg-neutral-950 border border-neutral-900 backdrop-blur-md flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
            <div>
              <span className="text-[10px] uppercase font-bold text-emerald-400 font-mono tracking-widest block">Gabarito e Revisão de Simulado</span>
              <h3 className="text-base font-bold text-neutral-100 mt-1">{reviewExam?.title}</h3>
              <p className="text-[11px] text-neutral-500 mt-0.5 font-mono">Realizado por: {studentName} • Turma: {studentClass} • Nota de acertos</p>
            </div>
            
            <button
              onClick={() => {
                setReviewExam(null);
                setReviewSubmission(null);
              }}
              className="px-4 py-2 bg-neutral-900 border border-neutral-850 hover:text-white rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Voltar ao Início</span>
            </button>
          </div>

          {/* Highlight performance banner */}
          {reviewSubmission && reviewExam && (() => {
            const status = getExamSubmissionStatus(reviewExam, reviewSubmission);

            if (status.hasPendingWritten) {
              if (status.isPurelyWritten) {
                return (
                  <div className="p-6 rounded-3xl bg-neutral-950 border border-amber-500/20 flex flex-col sm:flex-row justify-between items-center text-center sm:text-left gap-4 gap-y-6">
                    <div className="flex items-center gap-4">
                      <div className="p-3.5 bg-amber-500/10 border border-amber-500/25 rounded-2xl shrink-0">
                        <Clock className="w-6 h-6 text-amber-400 animate-pulse" />
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-amber-300">Envio Concluído • Aguardando Correção da Professora</h4>
                        <p className="text-xs text-neutral-400 mt-1">Suas respostas discursivas foram salvas e aguardam a avaliação da professora.</p>
                      </div>
                    </div>
                    <div className="flex flex-col items-center sm:items-end">
                      <p className="text-[9px] text-neutral-500 uppercase tracking-widest font-bold block mb-1">Nota Geral</p>
                      <p className="font-mono text-3xl font-extrabold text-amber-400 flex items-baseline gap-1">
                        <span>—</span>
                        <span className="text-sm text-neutral-500 font-normal">/ {status.totalExamPoints.toFixed(1)}</span>
                      </p>
                      <span className="text-[10px] text-amber-400 font-bold bg-amber-500/10 border border-amber-500/30 px-2.5 py-0.5 rounded-full mt-1.5 flex items-center gap-1">
                        ⏳ Correção Manual Pendente
                      </span>
                    </div>
                  </div>
                );
              }

              // Mixed: multiple choice + pending written
              return (
                <div className="p-6 rounded-3xl bg-neutral-950 border border-amber-500/20 flex flex-col sm:flex-row justify-between items-center text-center sm:text-left gap-4 gap-y-6">
                  <div className="flex items-center gap-4">
                    <div className="p-3.5 bg-amber-500/10 border border-amber-500/25 rounded-2xl shrink-0">
                      <Clock className="w-6 h-6 text-amber-400 animate-pulse" />
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-amber-300">Correção Parcial • Aguardando Discursivas</h4>
                      <p className="text-xs text-neutral-400 mt-1">A nota das questões de múltipla escolha foi calculada. As questões discursivas estão aguardando correção.</p>
                    </div>
                  </div>
                  <div className="flex flex-col items-center sm:items-end">
                    <div className="flex items-center gap-2 mb-1.5">
                      <span className="text-[10px] font-mono text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-md font-semibold">
                        Objetiva: {status.objectiveEarned.toFixed(1)} / {status.objectivePoints.toFixed(1)}
                      </span>
                      <span className="text-[10px] font-mono text-amber-400 bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 rounded-md font-semibold">
                        Discursiva: ⏳ {status.pendingWrittenCount} pendente(s)
                      </span>
                    </div>
                    <p className="text-[9px] text-neutral-500 uppercase tracking-widest font-bold block">Nota Geral Parcial</p>
                    <p className="font-mono text-3xl font-extrabold text-amber-400 flex items-baseline gap-1">
                      <span>{status.objectiveEarned.toFixed(1)}*</span>
                      <span className="text-sm text-neutral-500 font-normal">/ {status.totalExamPoints.toFixed(1)}</span>
                    </p>
                    <span className="text-[10px] text-neutral-400 block mt-0.5">({status.objectiveCorrectCount} de {status.multipleCount} acertos obj. • *Nota Parcial)</span>
                  </div>
                </div>
              );
            }

            // Fully graded
            return (
              <div className="p-6 rounded-3xl bg-neutral-950 border border-neutral-900 flex flex-col sm:flex-row justify-between items-center text-center sm:text-left gap-4 gap-y-6">
                <div className="flex items-center gap-4">
                  <div className="p-3.5 bg-emerald-500/10 border border-emerald-500/25 rounded-2xl shrink-0">
                    <Trophy className="w-6 h-6 text-emerald-400 animate-bounce" />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-neutral-250">Correção Concluída!</h4>
                    <p className="text-xs text-neutral-500 mt-1">Todas as questões foram avaliadas e sua nota foi consolidada.</p>
                  </div>
                </div>
                <div className="flex flex-col items-center sm:items-end">
                  {status.writtenCount > 0 && status.multipleCount > 0 && (
                    <div className="flex items-center gap-2 mb-1.5">
                      <span className="text-[10px] font-mono text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-md font-semibold">
                        Objetiva: {status.objectiveEarned.toFixed(1)} / {status.objectivePoints.toFixed(1)}
                      </span>
                      <span className="text-[10px] font-mono text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-md font-semibold">
                        Discursiva: +{status.writtenEarned.toFixed(1)} / {status.writtenPoints.toFixed(1)}
                      </span>
                    </div>
                  )}
                  <p className="text-[9px] text-neutral-500 uppercase tracking-widest font-bold block mb-1">Nota Geral</p>
                  <p className="font-mono text-3xl font-extrabold text-emerald-400 flex items-baseline gap-1">
                    <span>{reviewSubmission.score.toFixed(1)}</span>
                    <span className="text-sm text-neutral-500 font-normal">/ {status.totalExamPoints.toFixed(1)}</span>
                  </p>
                  <span className="text-[10px] text-neutral-450 block mt-1">({reviewSubmission.correct_count} de {reviewSubmission.total_questions} acertos)</span>
                </div>
              </div>
            );
          })()}

          {/* Conversão da Prova em XP & Penalidades Disciplinares */}
          {reviewSubmission && (() => {
            const xpBreakdown = computeSubmissionXP(reviewSubmission);
            const isNegativeSubmission = xpBreakdown.netXp < 0;

            return (
              <div className={`p-5 rounded-3xl border ${isNegativeSubmission ? 'bg-rose-950/20 border-rose-900/60 shadow-[0_0_20px_rgba(244,63,94,0.1)]' : 'bg-[#121915] border-[#27322d]'} space-y-3`}>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/5 pb-2.5">
                  <span className={`text-[11px] font-mono uppercase font-bold tracking-wider flex items-center gap-2 ${isNegativeSubmission ? 'text-rose-400' : 'text-[#55e6b5]'}`}>
                    {isNegativeSubmission ? <AlertTriangle className="w-4 h-4 text-rose-400" /> : <Sparkles className="w-4 h-4 text-[#55e6b5]" />}
                    Conversão desta Prova em Conquistas & XP
                  </span>
                  <div className={`text-sm font-black font-mono px-3 py-1 rounded-xl border ${isNegativeSubmission ? 'bg-rose-950/60 text-rose-400 border-rose-500/40' : 'bg-[#1b3d30] text-[#55e6b5] border-[#55e6b5]/30'}`}>
                    {xpBreakdown.netXp > 0 ? `+${xpBreakdown.netXp.toLocaleString('pt-BR')} XP` : `${xpBreakdown.netXp.toLocaleString('pt-BR')} XP`}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <div className="space-y-1">
                    <div className="flex justify-between text-neutral-300">
                      <span>Conversão da Nota ({reviewSubmission.score !== undefined ? Number(reviewSubmission.score).toFixed(1) : 0} pts):</span>
                      <b className="font-mono text-[#55e6b5]">+{xpBreakdown.scoreXp} XP</b>
                    </div>
                    <div className="flex justify-between text-neutral-300">
                      <span>Acertos de Múltipla Escolha:</span>
                      <b className="font-mono text-[#55e6b5]">+{xpBreakdown.correctAnswersXp} XP</b>
                    </div>
                    {xpBreakdown.perfectScoreBonus > 0 && (
                      <div className="flex justify-between text-amber-300">
                        <span>Bônus Gabarito Perfeito:</span>
                        <b className="font-mono">+{xpBreakdown.perfectScoreBonus} XP</b>
                      </div>
                    )}
                    {xpBreakdown.integrityBonus > 0 && (
                      <div className="flex justify-between text-emerald-300">
                        <span>Bônus Integridade (0 saídas):</span>
                        <b className="font-mono">+{xpBreakdown.integrityBonus} XP</b>
                      </div>
                    )}
                  </div>

                  <div className="space-y-1 sm:border-l sm:border-white/5 sm:pl-3">
                    {xpBreakdown.penaltiesXp > 0 ? (
                      <>
                        <div className="flex justify-between text-rose-400 font-semibold">
                          <span>Penalidades por Cola/Infrações:</span>
                          <b className="font-mono text-rose-400">-{xpBreakdown.penaltiesXp} XP</b>
                        </div>
                        {xpBreakdown.infractionDetails.map((det, dIdx) => (
                          <div key={dIdx} className="text-[10px] text-rose-300/80 font-mono pl-1">
                            • {det}
                          </div>
                        ))}
                      </>
                    ) : (
                      <div className="text-[11px] text-neutral-400 flex items-center gap-1.5 pt-1">
                        <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                        Nenhuma violação ou tentativa de cola detectada. Bônus integral creditado!
                      </div>
                    )}
                  </div>
                </div>

                {isNegativeSubmission && (
                  <div className="text-[10px] text-rose-300 bg-rose-950/40 border border-rose-900/50 p-2.5 rounded-xl font-medium">
                    ⚠️ Atenção: Devido a violações de tela cheia, colagem de texto ou infrações, esta prova resultou em <b>XP Negativo ({xpBreakdown.netXp} XP)</b> debitado na sua conta. Realize novas atividades com integridade para recuperar seu saldo.
                  </div>
                )}
              </div>
            );
          })()}

          {/* Telemetria e Integridade da Tentativa */}
          {reviewSubmission?.telemetry && (
            <div className="p-5 rounded-3xl bg-neutral-950/70 border border-neutral-900 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono uppercase font-bold text-neutral-450 tracking-wider flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 text-emerald-400" />
                  Relatório de Integridade e Telemetria
                </span>
                {reviewSubmission.telemetry.pasted_texts && reviewSubmission.telemetry.pasted_texts.length > 0 ? (
                  <span className="px-2.5 py-0.5 bg-red-500/15 text-red-300 border border-red-500/30 text-[10px] font-mono font-bold rounded-full">
                    {reviewSubmission.telemetry.pasted_texts.length} colagem(ns) registrada(s)
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[10px] font-mono font-bold rounded-full">
                    Respostas 100% Digitadas Manualmente
                  </span>
                )}
              </div>

              {reviewSubmission.telemetry.pasted_texts && reviewSubmission.telemetry.pasted_texts.length > 0 && (
                <div className="p-3 bg-red-950/20 border border-red-500/20 rounded-2xl space-y-2 text-left">
                  <span className="text-[10px] font-mono font-bold text-red-400 block">
                    Trechos de texto colados identificados durante a prova:
                  </span>
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {reviewSubmission.telemetry.pasted_texts.map((pItem: any, idx: number) => (
                      <div key={idx} className="p-2 bg-black/60 rounded-xl border border-red-500/20 text-[11px] font-mono text-neutral-300">
                        <span className="text-red-400 text-[10px] block mb-0.5">Questão {pItem.questionIndex || 'Discursiva'} • {pItem.charactersCount} caracteres:</span>
                        "{pItem.pastedContent}"
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Questions overview */}
          <div className="space-y-6 pt-2">
            <h4 className="text-xs font-mono uppercase tracking-widest text-neutral-550 border-b border-neutral-900 pb-2">Lista das Perguntas Solucionadas</h4>
            {reviewExam?.questions?.map((q, idx) => {
              const studentAnswer = reviewSubmission?.answers?.[q.id];
              const qPts = q.points !== undefined && q.points > 0 ? q.points : 1.0;
              const hasStudentAnswer = studentAnswer !== undefined && studentAnswer !== null && studentAnswer !== '' && studentAnswer !== 'undefined';
              const isCorrect = q.type === 'multiple' && hasStudentAnswer && Number(studentAnswer) === q.correctOption;
              const manualGrade = reviewSubmission?.manual_grades?.[q.id] || reviewSubmission?.telemetry?.manual_grades?.[q.id];

              return (
                <div key={q.id} className="p-6 rounded-3xl bg-neutral-950/60 border border-neutral-900 backdrop-blur-md space-y-4">
                  <div className="flex justify-between items-start gap-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-mono font-bold text-neutral-500">
                        QUESTÃO {idx + 1} ({q.type === 'multiple' ? 'Múltipla Escolha' : 'Discursiva'}) • Valendo {qPts} pt(s)
                      </span>
                      {q.isEnem && (
                        <span className="px-2.5 py-0.5 bg-amber-500/10 text-amber-400 border border-amber-500/20 text-[10px] font-extrabold rounded-lg">
                          ENEM {q.enemYear || ""}
                        </span>
                      )}
                    </div>
                    {q.type === 'multiple' ? (
                      !hasStudentAnswer ? (
                        <span className="px-2.5 py-0.5 bg-neutral-800 border border-neutral-700 text-neutral-400 text-[10px] font-bold rounded-lg">
                          Não Respondida (0.0 pt)
                        </span>
                      ) : isCorrect ? (
                        <span className="px-2.5 py-0.5 bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[10px] font-bold rounded-lg flex items-center gap-1">
                          Correto (+{qPts.toFixed(1)} pt)
                        </span>
                      ) : (
                        <span className="px-2.5 py-0.5 bg-rose-500/10 border border-rose-500/20 text-red-400 text-[10px] font-bold rounded-lg flex items-center gap-1">
                          Incorreto (+0.0 pt)
                        </span>
                      )
                    ) : !hasStudentAnswer ? (
                      <span className="px-2.5 py-0.5 bg-neutral-800 border border-neutral-700 text-neutral-400 text-[10px] font-bold rounded-lg">
                        Não Respondida (0.0 pt)
                      </span>
                    ) : manualGrade ? (
                      <span className={`px-2.5 py-0.5 text-[10px] font-bold rounded-lg border ${
                        manualGrade.status === 'correct'
                          ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                          : manualGrade.status === 'half'
                          ? 'bg-amber-500/10 text-amber-400 border-amber-500/30'
                          : 'bg-rose-500/10 text-rose-400 border-rose-500/30'
                      }`}>
                        Avaliado: +{manualGrade.pointsAwarded.toFixed(1)} pt(s)
                      </span>
                    ) : (
                      <span className="px-2.5 py-0.5 bg-amber-500/10 border border-amber-500/30 text-amber-400 text-[10px] font-bold rounded-lg animate-pulse">
                        ⏳ Aguardando Correção da Professora
                      </span>
                    )}
                  </div>

                  <p className="text-xs md:text-sm font-semibold text-neutral-250 leading-relaxed whitespace-pre-wrap font-sans">{q.text}</p>
                  
                  {q.imageUrls && q.imageUrls.length > 0 ? (
                    <div className="grid grid-cols-2 gap-2 mt-2 w-full max-w-lg">
                      {q.imageUrls.map((img, imgIdx) => (
                        <div 
                          key={imgIdx} 
                          className="rounded-xl overflow-hidden border border-neutral-900 aspect-video bg-neutral-950 flex items-center justify-center cursor-zoom-in group relative"
                          onClick={() => window.dispatchEvent(new CustomEvent('wsm-open-image-fullscreen', { detail: img }))}
                          title="Clique para ampliar"
                        >
                          <img src={img} alt={`Imagem ${imgIdx+1}`} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" referrerPolicy="no-referrer" />
                          <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                            <span className="text-[10px] font-bold text-white bg-black/60 px-1.5 py-0.5 rounded">Ampliar</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : q.imageUrl ? (
                    <div 
                      className="rounded-xl border border-neutral-900 overflow-hidden max-h-48 w-fit bg-neutral-950 p-1 cursor-zoom-in group relative"
                      onClick={() => window.dispatchEvent(new CustomEvent('wsm-open-image-fullscreen', { detail: q.imageUrl }))}
                      title="Clique para ampliar"
                    >
                      <img src={q.imageUrl} alt="Questão ilustração" className="max-h-44 object-contain group-hover:scale-[1.02] transition-transform duration-300" referrerPolicy="no-referrer" />
                      <div className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center rounded-xl">
                        <span className="text-xs font-bold text-white bg-black/60 px-2 py-1 rounded-lg">Ampliar</span>
                      </div>
                    </div>
                  ) : null}

                  {/* Multiple Choice Color coded */}
                  {q.type === 'multiple' && q.options && (
                    <div className="space-y-2 mt-3">
                      {q.options.map((option, oIdx) => {
                        const isStudentChoice = hasStudentAnswer && Number(studentAnswer) === oIdx;
                        const isCorrectChoice = q.correctOption === oIdx;

                        let style = "bg-neutral-950 border-neutral-900 text-neutral-450";
                        if (isStudentChoice && isCorrectChoice) {
                          style = "bg-emerald-500/5 border-emerald-500/35 text-emerald-300 font-semibold";
                        } else if (isStudentChoice && !isCorrectChoice) {
                          style = "bg-red-500/5 border-red-500/35 text-red-350 font-semibold";
                        } else if (isCorrectChoice) {
                          style = "bg-emerald-500/5 border-emerald-500/10 text-emerald-450";
                        }

                        return (
                          <div key={oIdx} className={`p-3 border rounded-xl text-xs flex justify-between items-center gap-4 ${style}`}>
                            <span className="whitespace-pre-wrap">{String.fromCharCode(65 + oIdx)}) {option}</span>
                            <div className="flex items-center gap-2 font-mono text-[9px] uppercase tracking-wide">
                              {isStudentChoice && <span className="font-extrabold">Sua Resposta</span>}
                              {isCorrectChoice && <span className="text-emerald-400 font-extrabold">[Gabarito]</span>}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Written Answer styling */}
                  {q.type === 'written' && (
                    <div className="space-y-3">
                      <div className="p-4 bg-neutral-950 border border-neutral-900 rounded-2xl">
                        <p className="text-[9px] uppercase tracking-widest font-mono font-bold text-neutral-500 block mb-1">Sua resposta escrita:</p>
                        <p className="text-xs text-neutral-300 italic whitespace-pre-wrap">{studentAnswer ? String(studentAnswer) : 'Nenhuma resposta inserida.'}</p>
                      </div>

                      {/* Manual Grade feedback display for student */}
                      {manualGrade ? (
                        <div className="p-4 bg-neutral-900/50 border border-emerald-500/20 rounded-2xl space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-bold text-emerald-400 font-mono uppercase tracking-wider flex items-center gap-1">
                              {manualGrade.gradedBy === 'ai' ? (
                                <span>Correção Automática por IA (Athenas AI):</span>
                              ) : (
                                <span>Avaliação da Professora:</span>
                              )}
                            </span>
                            <span className="text-xs font-extrabold text-emerald-300 font-mono">
                              +{manualGrade.pointsAwarded.toFixed(1)} / {qPts.toFixed(1)} pt(s)
                            </span>
                          </div>
                          {manualGrade.comment && (
                            <p className="text-xs text-neutral-300 italic bg-neutral-950 p-2.5 rounded-xl border border-neutral-850">
                              "{manualGrade.comment}"
                            </p>
                          )}
                        </div>
                      ) : q.correctionType === 'ai' ? (
                        <div className="p-3.5 bg-emerald-500/10 border border-emerald-500/20 rounded-2xl flex items-center justify-between gap-2">
                          <span className="text-xs text-emerald-300 font-bold flex items-center gap-1.5 font-mono">
                            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping shrink-0" />
                            <span>Processando Correção por IA...</span>
                          </span>
                          <span className="text-[10px] text-neutral-400 font-mono">Em breve atualizado</span>
                        </div>
                      ) : (
                        <div className="p-3 bg-neutral-950 border border-neutral-900 rounded-xl text-[11px] text-neutral-500 font-mono italic">
                          Questão aguardando avaliação manual da professora no painel.
                        </div>
                      )}
                    </div>
                  )}

                  {/* Feedback commented */}
                  {q.explanation && (
                    <div className="p-3.5 bg-neutral-900/40 border border-neutral-900 rounded-xl mt-3 text-xs text-neutral-400 leading-normal">
                      <strong className="text-emerald-400">Gabarito comentado:</strong> {q.explanation}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex justify-end pt-5">
            <button
              onClick={() => {
                setReviewExam(null);
                setReviewSubmission(null);
              }}
              className="px-6 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-neutral-950 font-extrabold text-xs rounded-xl transition-all cursor-pointer"
            >
              Concluir Revisão
            </button>
          </div>
        </div>
      )}

      {/* CONFIRMATION START EXAM MODAL */}
      {showConfirmStart && (() => {
        const { settings } = parseExamSettings(showConfirmStart.description);
        const isCont = settings.is_controlled === true;
        const timeLimit = settings.duration_minutes || 0;
        const totalQuestions = showConfirmStart.questions?.length || 0;
        const totalPoints = showConfirmStart.total_points || 10;
        const subject = showConfirmStart.subject || 'Geral';

        return (
          <div className="fixed inset-0 z-[10000] bg-black/85 backdrop-blur-md flex items-center justify-center p-4 sm:p-6 animate-fadeIn overflow-y-auto">
            <div className={`bg-neutral-950 border ${isCont ? 'border-amber-500/30' : 'border-emerald-500/30'} rounded-3xl p-6 sm:p-8 max-w-xl w-full text-left space-y-5 shadow-2xl shadow-emerald-950/20 animate-scaleUp relative my-auto`}>
              
              {/* Header Badge & Title */}
              <div className="flex items-start gap-4">
                <div className={`w-12 h-12 shrink-0 ${isCont ? 'bg-amber-500/10 text-amber-400 border-amber-500/25' : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25'} rounded-2xl flex items-center justify-center border shadow-inner`}>
                  {isCont ? <ShieldAlert className="w-6 h-6" /> : <ClipboardList className="w-6 h-6" />}
                </div>
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-mono">
                      {subject}
                    </span>
                    {isCont ? (
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-500/10 text-amber-400 border border-amber-500/20 font-mono flex items-center gap-1">
                        <Lock className="w-3 h-3" /> Tentativa Única
                      </span>
                    ) : (
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-neutral-900 text-neutral-400 border border-neutral-800 font-mono">
                        Ritmo Livre
                      </span>
                    )}
                  </div>
                  <h3 className="text-lg sm:text-xl font-bold text-neutral-100 font-display line-clamp-2">
                    {showConfirmStart.title}
                  </h3>
                  <p className="text-xs text-neutral-400">
                    O simulado vai começar! Leia com atenção as orientações antes de iniciar:
                  </p>
                </div>
              </div>

              {/* Info Grid (Time, Questions, Anti-Cheat) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Duração */}
                <div className="bg-neutral-900/60 border border-neutral-850 rounded-2xl p-3.5 flex items-start gap-3">
                  <div className="w-8 h-8 rounded-xl bg-neutral-800 flex items-center justify-center shrink-0 text-emerald-400">
                    <Clock className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-[11px] font-semibold text-neutral-400 block">Tempo de Prova</span>
                    <span className="text-xs font-bold text-neutral-200 block mt-0.5">
                      {timeLimit > 0 ? `${timeLimit} minutos cronometrados` : 'Sem limite de tempo'}
                    </span>
                  </div>
                </div>

                {/* Questões */}
                <div className="bg-neutral-900/60 border border-neutral-850 rounded-2xl p-3.5 flex items-start gap-3">
                  <div className="w-8 h-8 rounded-xl bg-neutral-800 flex items-center justify-center shrink-0 text-emerald-400">
                    <BookOpen className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-[11px] font-semibold text-neutral-400 block">Estrutura</span>
                    <span className="text-xs font-bold text-neutral-200 block mt-0.5">
                      {totalQuestions > 0 ? `${totalQuestions} questões` : 'Múltiplas questões'} • {totalPoints} pts
                    </span>
                  </div>
                </div>
              </div>

              {/* Anti-cheat & Focus Rules Explanation */}
              {isCont ? (
                <div className="bg-amber-500/5 border border-amber-500/20 rounded-2xl p-4 space-y-2">
                  <div className="flex items-center gap-2 text-amber-400 font-bold text-xs">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span>Regras do Sistema Anti-Cola Ativado:</span>
                  </div>
                  <ul className="text-[11.5px] text-neutral-300 space-y-1.5 list-disc pl-4 leading-relaxed">
                    <li><strong className="text-neutral-100">Não troque de aba</strong> nem minimize o navegador durante o teste.</li>
                    <li><strong className="text-neutral-100">Permaneça em tela cheia</strong> até clicar em finalizar e entregar.</li>
                    <li>O sistema monitora trocas de foco e tentativas de cópia para o professor.</li>
                  </ul>
                </div>
              ) : (
                <div className="bg-emerald-500/5 border border-emerald-500/20 rounded-2xl p-3.5 flex items-center gap-3">
                  <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
                  <p className="text-[11.5px] text-neutral-300 leading-relaxed">
                    Você pode responder com tranquilidade e revisar suas respostas antes de enviar.
                  </p>
                </div>
              )}

              {/* Important Exit Warning Card */}
              <div className="bg-red-500/10 border border-red-500/25 rounded-2xl p-3.5 flex items-start gap-3 text-red-300">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <p className="text-[11.5px] leading-relaxed">
                  <strong className="text-red-200 font-bold">Aviso importante:</strong> Ao iniciar, não feche o navegador nem saia da página do simulado. Se sair, sua prova será enviada automaticamente com o que foi respondido e não será possível refazer.
                </p>
              </div>

              {/* Actions */}
              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowConfirmStart(null)}
                  className="px-5 py-2.5 bg-neutral-900 hover:bg-neutral-800 text-neutral-400 hover:text-neutral-200 rounded-xl text-xs font-bold cursor-pointer transition-all border border-neutral-800"
                >
                  Voltar
                </button>
                <button
                  type="button"
                  onClick={() => handleConfirmStartExam(showConfirmStart)}
                  className="px-6 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-neutral-950 rounded-xl text-xs font-black cursor-pointer transition-all flex items-center gap-2 shadow-lg shadow-emerald-500/20 hover:scale-[1.02] active:scale-[0.98]"
                >
                  <span>Iniciar Simulado</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* TIMEOUT NOTIFICATION MODAL */}
      {timeoutModalShown && (
        <div className="fixed inset-0 z-[10000] bg-black/80 backdrop-blur-md flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-neutral-950 border border-amber-500/30 rounded-3xl p-8 max-w-lg w-full text-center space-y-6 shadow-2xl animate-scaleUp">
            <div className="w-16 h-16 bg-amber-500/10 text-amber-500 rounded-full flex items-center justify-center mx-auto border border-amber-500/20">
              <Clock className="w-8 h-8" />
            </div>
            <div className="space-y-2">
              <h3 className="text-xl font-bold text-neutral-100">O tempo acabou!</h3>
              <p className="text-neutral-400 text-xs">
                O tempo limite deste simulado foi atingido.
              </p>
            </div>
            <p className="text-emerald-405 text-emerald-400 text-xs font-semibold leading-relaxed">
              Suas respostas feitas até o momento foram salvas e enviadas automaticamente para o professor.
            </p>
            <button
              onClick={() => setTimeoutModalShown(false)}
              className="px-6 py-2 bg-emerald-500 hover:bg-emerald-400 text-neutral-950 rounded-xl text-xs font-bold cursor-pointer transition-all mx-auto block shadow-md"
            >
              Entendido
            </button>
          </div>
        </div>
      )}

      {/* MODAL VERMELHO DE ALERTA: QUESTÕES NÃO RESPONDIDAS */}
      {unansweredWarningData && (
        <div className="fixed inset-0 z-[10000] bg-black/85 backdrop-blur-md flex items-center justify-center p-4 sm:p-6 animate-fadeIn overflow-y-auto">
          <div className="bg-neutral-950 border-2 border-red-500/50 rounded-3xl p-6 sm:p-8 max-w-lg w-full text-left space-y-5 shadow-2xl shadow-red-950/60 animate-scaleUp relative my-auto">
            
            {/* Header com ícone de alerta vermelho em destaque */}
            <div className="flex items-start gap-4">
              <div className="w-14 h-14 bg-red-500/15 text-red-400 border border-red-500/30 rounded-2xl flex items-center justify-center shrink-0 shadow-lg shadow-red-500/10">
                <AlertTriangle className="w-7 h-7 text-red-400 animate-pulse" />
              </div>
              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-red-500/20 text-red-300 border border-red-500/30 font-mono">
                    Atenção antes de entregar
                  </span>
                </div>
                <h3 className="text-xl font-black text-neutral-100 font-display">
                  Questões em Branco!
                </h3>
                <p className="text-xs text-neutral-400">
                  Você ainda possui <strong className="text-red-400 font-bold">{unansweredWarningData.unansweredIndices.length} de {unansweredWarningData.totalQuestions} questões</strong> sem responder.
                </p>
              </div>
            </div>

            {/* Caixa vermelha destacando que questão em branco = erro (nota 0) */}
            <div className="bg-red-500/10 border border-red-500/30 rounded-2xl p-4 space-y-1.5 text-red-200">
              <div className="flex items-center gap-2 text-red-400 font-bold text-xs uppercase tracking-wide">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>As questões em branco serão zeradas:</span>
              </div>
              <p className="text-xs text-neutral-300 leading-relaxed">
                Ao enviar agora, cada questão não respondida será automaticamente considerada como <strong>erro (nota zero)</strong>. Tem certeza de que deseja entregar o simulado assim mesmo?
              </p>
            </div>

            {/* Atalhos para as questões não respondidas */}
            <div className="space-y-2">
              <span className="text-[11px] font-bold text-neutral-400 uppercase tracking-wider block">
                Clique para ir direto à questão e responder:
              </span>
              <div className="flex flex-wrap gap-2 max-h-36 overflow-y-auto p-1 scrollbar-thin scrollbar-thumb-neutral-800">
                {unansweredWarningData.unansweredIndices.map((qIdx) => (
                  <button
                    key={qIdx}
                    type="button"
                    onClick={() => {
                      changeQuestion(qIdx);
                      setUnansweredWarningData(null);
                    }}
                    className="px-3 py-1.5 bg-neutral-900 hover:bg-neutral-850 border border-red-500/30 hover:border-red-400 text-red-300 text-xs font-bold rounded-xl transition-all cursor-pointer flex items-center gap-1.5 group shadow-sm"
                    title={`Ir para a Questão ${qIdx + 1}`}
                  >
                    <span>Questão {qIdx + 1}</span>
                    <ArrowRight className="w-3 h-3 group-hover:translate-x-0.5 transition-transform text-red-400" />
                  </button>
                ))}
              </div>
            </div>

            {/* Botões de Ação */}
            <div className="flex flex-col sm:flex-row items-center justify-end gap-3 pt-3 border-t border-neutral-900">
              <button
                type="button"
                onClick={() => setUnansweredWarningData(null)}
                className="w-full sm:w-auto px-5 py-2.5 bg-neutral-900 hover:bg-neutral-850 text-neutral-300 hover:text-white rounded-xl text-xs font-bold transition-all border border-neutral-800 cursor-pointer text-center"
              >
                Voltar e responder
              </button>
              <button
                type="button"
                onClick={() => executeFinalSubmitExam()}
                disabled={submitting}
                className="w-full sm:w-auto px-6 py-2.5 bg-red-600 hover:bg-red-500 active:scale-[0.98] text-white font-black rounded-xl text-xs transition-all shadow-lg shadow-red-600/30 cursor-pointer flex items-center justify-center gap-2"
              >
                <span>{submitting ? "Enviando..." : "Enviar assim mesmo"}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>

          </div>
        </div>
      )}
    </div>
  );
}
