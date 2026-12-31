import React, { useState, useEffect, useCallback } from "react";
import { motion } from "motion/react";
import { supabase } from "../supabase";
import {
  Users,
  Search,
  ChevronLeft,
  ChevronRight,
  BookOpen,
  Key,
  ClipboardList,
  Megaphone,
  AlertTriangle,
  CheckCircle,
  Bell,
  Star,
  Check
} from "lucide-react";
import StudentSimulados from "./StudentSimulados";
import StudentAnnouncements from "./StudentAnnouncements";
import type { VirtualClass, UserProfile } from "../types";
import { areTurmasMatching, safeUpsertUserProfile, setWelcomeModalDismissedInDb } from "../utils/profileDb";
import { ClassIconDisplay } from "./ClassIconDisplay";

interface StudentVirtualClassesProps {
  email: string;
  studentName: string;
  officialTurma: string;
  activeTurma?: string;
  onSelectActiveTurma?: (turma: string) => void;
  teachers: any[];
  onExamActiveChange?: (active: boolean) => void;
}

export default function StudentVirtualClasses({
  email,
  studentName,
  officialTurma,
  activeTurma,
  onSelectActiveTurma,
  teachers,
  onExamActiveChange
}: StudentVirtualClassesProps) {
  const [virtualClasses, setVirtualClasses] = useState<VirtualClass[]>([]);
  const [classmates, setClassmates] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [joinCode, setJoinCode] = useState("");
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joinSuccess, setJoinSuccess] = useState<string | null>(null);
  const [selectedClass, setSelectedClass] = useState<string | null>(null);
  const [activeSubTab, setActiveSubTab] = useState<"simulados" | "provas" | "alunos">("simulados");
  const [isExamActive, setIsExamActive] = useState(false);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [isJoinModalOpen, setIsJoinModalOpen] = useState(false);

  const fetchNotifications = useCallback(async () => {
    try {
      const { data: userProfile } = await supabase
        .from("wsm_user_profiles")
        .select("id")
        .eq("email", email.toLowerCase())
        .maybeSingle();

      if (userProfile?.id) {
        const { data } = await supabase
          .from("wsm_notifications")
          .select("*")
          .eq("user_id", userProfile.id)
          .eq("is_read", false);
        setNotifications(data || []);
      }
    } catch (err) {
      console.error("Error fetching room notifications:", err);
    }
  }, [email]);

  useEffect(() => {
    fetchNotifications();
    const interval = setInterval(fetchNotifications, 5000);
    return () => clearInterval(interval);
  }, [fetchNotifications]);

  const hasNotificationForRoom = (clsName: string) => {
    if (!notifications || notifications.length === 0) return false;
    const clsLower = clsName.toLowerCase();
    const vc = virtualClasses.find((v) => v.name.toLowerCase() === clsLower);
    const teacherEmail = vc?.teacher_email?.toLowerCase();

    return notifications.some((n) => {
      if (n.is_read) return false;
      const titleLower = (n.title || "").toLowerCase();
      const msgLower = (n.message || "").toLowerCase();

      if (titleLower.includes(clsLower) || msgLower.includes(clsLower)) return true;
      if (teacherEmail && (msgLower.includes(teacherEmail) || titleLower.includes(teacherEmail))) return true;
      if (clsName === officialTurma) {
        if (titleLower.includes(officialTurma.toLowerCase()) || msgLower.includes(officialTurma.toLowerCase())) return true;
      }
      return false;
    });
  };

  const handleOpenRoom = async (clsName: string) => {
    setSelectedClass(clsName);
    try {
      const { data: userProfile } = await supabase
        .from("wsm_user_profiles")
        .select("id")
        .eq("email", email.toLowerCase())
        .maybeSingle();

      if (userProfile?.id) {
        await supabase
          .from("wsm_notifications")
          .update({ is_read: true })
          .eq("user_id", userProfile.id)
          .eq("is_read", false);

        setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
      }
    } catch (err) {
      console.error("Error clearing notifications:", err);
    }
  };

  const handleExamActiveChange = useCallback((active: boolean) => {
    setIsExamActive(active);
  }, []);

  useEffect(() => {
    if (onExamActiveChange) {
      onExamActiveChange(isExamActive);
    }
  }, [isExamActive, onExamActiveChange]);

  useEffect(() => {
    fetchClasses();
  }, [email, officialTurma]);

  const fetchClasses = async () => {
    setLoading(true);
    const cleanEmail = email.toLowerCase().trim();
    try {
      const { data, error } = await supabase
        .from("wsm_virtual_classes")
        .select("*")
        .order("created_at", { ascending: false });

      if (error) throw error;

      const filtered = (data || []).filter((vc: any) => {
        let emails: string[] = [];
        if (Array.isArray(vc.student_emails)) {
          emails = vc.student_emails;
        } else if (typeof vc.student_emails === "string") {
          try {
            emails = JSON.parse(vc.student_emails);
          } catch {
            emails = vc.student_emails.split(",").map((s: string) => s.trim()).filter(Boolean);
          }
        }
        const inEmails = emails.some((e: any) => e && String(e).toLowerCase().trim() === cleanEmail);
        const matchesCohort = officialTurma ? areTurmasMatching(vc.name, officialTurma) || vc.access_code === officialTurma : false;
        return inEmails || matchesCohort;
      });

      setVirtualClasses(filtered);
    } catch (err) {
      console.error("Error fetching virtual classes:", err);
    } finally {
      setLoading(false);
    }
  };

  const handleJoinClass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCode.trim()) return;
    setJoining(true);
    setJoinError(null);
    setJoinSuccess(null);

    try {
      // Find class by code using maybeSingle() to avoid 406
      const { data: vClass, error } = await supabase
        .from("wsm_virtual_classes")
        .select("*")
        .eq("access_code", joinCode.trim())
        .maybeSingle();

      if (error || !vClass) {
        setJoinError("Código de sala inválido. Verifique com o seu professor e tente novamente.");
        setJoining(false);
        return;
      }

      const cleanEmail = email.toLowerCase().trim();
      let currentEmails: string[] = [];
      if (Array.isArray(vClass.student_emails)) {
        currentEmails = vClass.student_emails;
      } else if (typeof vClass.student_emails === "string") {
        try {
          currentEmails = JSON.parse(vClass.student_emails);
        } catch {
          currentEmails = vClass.student_emails.split(",").map((s: string) => s.trim()).filter(Boolean);
        }
      }

      if (!currentEmails.map((e: string) => String(e).toLowerCase().trim()).includes(cleanEmail)) {
        currentEmails.push(cleanEmail);
        const { error: updateError } = await supabase
          .from("wsm_virtual_classes")
          .update({ student_emails: currentEmails })
          .eq("id", vClass.id);

        if (updateError) throw updateError;
      }

      // Preserve student's official turma if already assigned; only set turma when empty
      const existingOfficialTurma = (officialTurma || "").trim();
      const canonicalTurmaToKeep = existingOfficialTurma || vClass.name;

      await safeUpsertUserProfile({
        email: cleanEmail,
        role: "student",
        turma: canonicalTurmaToKeep,
        welcome_modal_dismissed: true,
        nome_completo: studentName || cleanEmail.split("@")[0]
      });

      // Update local storage without overwriting the official turma
      try {
        localStorage.setItem(`wsm_profile_turma_${cleanEmail}`, canonicalTurmaToKeep);
        if (!existingOfficialTurma) {
          localStorage.setItem(`wsm_active_student_class_${cleanEmail}`, vClass.name);
        }
        localStorage.setItem(`wsm_dismissed_welcome_modal_${cleanEmail}`, "true");
      } catch {}

      setWelcomeModalDismissedInDb(cleanEmail);
      if (onSelectActiveTurma && !existingOfficialTurma) {
        onSelectActiveTurma(vClass.name);
      }
      setSelectedClass(vClass.name);

      setJoinSuccess(`Entrou na turma "${vClass.name}" com sucesso!`);
      setJoinCode("");
      setTimeout(() => {
        setIsJoinModalOpen(false);
        setJoinSuccess(null);
      }, 1500);
      fetchClasses();
    } catch (err: any) {
      console.error("Error joining class:", err);
      setJoinError(err.message || "Erro ao entrar na turma. Tente novamente.");
    } finally {
      setJoining(false);
    }
  };

  const loadClassmates = async (className: string) => {
    try {
      // If it's the official class, fetch users by turma (public display fields only)
      if (className === officialTurma) {
        const { data, error } = await supabase
          .from("wsm_user_profiles")
          .select("id, nome_completo, numero_chamada")
          .eq("role", "student")
          .eq("turma", officialTurma)
          .order("nome_completo", { ascending: true });
        
        if (error) throw error;
        setClassmates((data || []) as any);
      } else {
        // If virtual class, fetch users by student_emails array (public display fields only)
        const vClass = virtualClasses.find(c => c.name === className);
        if (vClass && vClass.student_emails) {
          const { data, error } = await supabase
            .from("wsm_user_profiles")
            .select("id, nome_completo, numero_chamada")
            .eq("role", "student")
            .in("email", vClass.student_emails)
            .order("nome_completo", { ascending: true });
            
          if (error) throw error;
          setClassmates((data || []) as any);
        } else {
          setClassmates([]);
        }
      }
    } catch (err) {
      console.error("Error fetching classmates:", err);
    }
  };

  useEffect(() => {
    if (selectedClass) {
      loadClassmates(selectedClass);
    }
  }, [selectedClass]);

  const allClasses = [
    ...(officialTurma ? [officialTurma] : []),
    ...virtualClasses.map((vc) => vc.name),
  ];
  
  // ensure unique classes in case a virtual class has the same name
  const uniqueClasses = Array.from(new Set(allClasses));

  if (loading) {
    return (
      <div className="flex justify-center items-center h-64 text-emerald-400">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-emerald-500"></div>
      </div>
    );
  }

  return (
    <div className="w-full space-y-4 animate-fadeIn">
      {/* Section Head */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 px-0.5">
        <div>
          <h2 className="text-[19px] font-extrabold tracking-[-0.02em] text-[#f2f7f4]">
            Minhas Salas
          </h2>
          <p className="text-[13px] text-[rgba(235,245,240,0.5)] mt-0.5">
            Suas turmas oficiais e virtuais
          </p>
        </div>

        {!selectedClass && (
          <button
            type="button"
            onClick={() => setIsJoinModalOpen(true)}
            className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-full border border-[rgba(52,211,153,0.4)] bg-[rgba(52,211,153,0.07)] hover:bg-[rgba(52,211,153,0.14)] text-[#34d399] text-[13px] font-semibold transition-colors cursor-pointer self-start sm:self-auto shrink-0"
          >
            <Key className="w-3.5 h-3.5" />
            <span>Entrar em uma sala</span>
          </button>
        )}
      </div>

      {joinError && (
        <div className="p-4 rounded-[18px] bg-[rgba(255,69,58,0.1)] border border-[rgba(255,69,58,0.25)] text-[#ff6961] text-[13px] flex items-center justify-between gap-2 animate-fadeIn">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span className="font-medium">{joinError}</span>
          </div>
          <button
            type="button"
            onClick={() => setJoinError(null)}
            className="text-white/60 hover:text-white text-xs font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {joinSuccess && (
        <div className="p-4 rounded-[18px] bg-[rgba(52,211,153,0.1)] border border-[rgba(52,211,153,0.25)] text-[#34d399] text-[13px] flex items-center justify-between gap-2 animate-fadeIn">
          <div className="flex items-center gap-2">
            <CheckCircle className="w-4 h-4 shrink-0" />
            <span className="font-medium">{joinSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setJoinSuccess(null)}
            className="text-white/60 hover:text-white text-xs font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {!selectedClass ? (
        <div className="space-y-3.5">
          {/* Cards de aviso para salas com novas notificações */}
          {uniqueClasses.filter((cls) => hasNotificationForRoom(cls)).map((clsName) => (
            <motion.div
              key={`notif-banner-${clsName}`}
              onClick={() => handleOpenRoom(clsName)}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className="p-4 rounded-[20px] bg-[rgba(255,69,58,0.1)] border border-[rgba(255,69,58,0.28)] text-[#ffd7d4] flex flex-col sm:flex-row sm:items-center justify-between gap-4 cursor-pointer hover:bg-[rgba(255,69,58,0.15)] transition-colors backdrop-blur-[16px]"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-[12px] bg-[rgba(255,69,58,0.18)] text-[#ff6961] border border-[rgba(255,69,58,0.3)] flex items-center justify-center shrink-0">
                  <Bell className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-[14px] font-bold text-[#f2f7f4]">
                    Novas notificações na sala <span className="text-[#ff857d]">{clsName}</span>
                  </h4>
                  <p className="text-[12.5px] text-[rgba(255,215,212,0.75)] mt-0.5">
                    Clique para entrar e conferir os novos avisos e recados do professor.
                  </p>
                </div>
              </div>
              <div className="inline-flex items-center justify-center gap-1 text-[13px] font-semibold bg-[#ff453a] hover:bg-[#ff5a50] text-white px-4 h-9 rounded-full shrink-0 transition-colors">
                <span>Abrir Sala</span>
                <ChevronRight className="w-4 h-4" />
              </div>
            </motion.div>
          ))}

          {/* Grid 2 colunas de Salas */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {uniqueClasses.map((clsName) => {
              const isActive = clsName === activeTurma;
              const vc = virtualClasses.find((v) => v.name === clsName);
              const hasNotif = hasNotificationForRoom(clsName);

              return (
                <div
                  key={clsName}
                  className={`p-[18px] rounded-[20px] bg-white/[0.045] backdrop-blur-[16px] border transition-colors flex flex-col justify-between relative ${
                    isActive
                      ? "border-[rgba(52,211,153,0.32)]"
                      : hasNotif
                      ? "border-[rgba(255,69,58,0.4)]"
                      : "border-white/[0.08] hover:border-white/[0.15]"
                  }`}
                >
                  <div>
                    <div className="flex justify-between items-start gap-2">
                      <div
                        className={`w-[42px] h-[42px] rounded-[12px] border flex items-center justify-center shrink-0 ${
                          isActive
                            ? "bg-[rgba(52,211,153,0.12)] border-[rgba(52,211,153,0.26)] text-[#34d399]"
                            : hasNotif
                            ? "bg-[rgba(255,69,58,0.14)] border-[rgba(255,69,58,0.28)] text-[#ff6961]"
                            : "bg-white/[0.06] border-white/[0.12] text-[rgba(235,245,240,0.75)]"
                        }`}
                      >
                        <ClassIconDisplay icon={vc?.room_icon} className="w-5 h-5" />
                      </div>
                      {hasNotif && (
                        <span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold bg-[rgba(255,69,58,0.18)] text-[#ff857d] border border-[rgba(255,69,58,0.32)] px-2.5 py-0.5 rounded-full">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#ff453a] animate-pulse" />
                          Nova
                        </span>
                      )}
                    </div>

                    <h3 className="mt-3.5 text-[16px] font-bold tracking-[-0.015em] leading-[1.35] text-[#f2f7f4]">
                      {clsName}
                    </h3>
                    {vc && vc.teacher_email && (
                      <p className="mt-1 text-[12.5px] text-[rgba(235,245,240,0.5)] break-all">
                        Prof: {vc.teacher_email}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => handleOpenRoom(clsName)}
                    className="mt-[18px] w-full h-[38px] px-4 rounded-full bg-white/[0.09] hover:bg-[#34d399] text-[#f2f7f4] hover:text-[#04241a] text-[13.5px] font-semibold transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5"
                  >
                    <span>Abrir Sala</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}

            {uniqueClasses.length === 0 && (
              <div className="col-span-full p-8 rounded-[20px] border border-dashed border-white/[0.12] bg-white/[0.03] text-center">
                <BookOpen className="w-7 h-7 text-[rgba(235,245,240,0.4)] mx-auto mb-2.5" />
                <p className="text-[#f2f7f4] text-[14px] font-semibold">
                  Você ainda não está em nenhuma sala
                </p>
                <p className="text-[rgba(235,245,240,0.5)] text-[12.5px] mt-1">
                  Insira o código fornecido pelo seu professor para entrar.
                </p>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Room Header */}
          {!isExamActive && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-[20px] bg-white/[0.045] border border-white/[0.08] backdrop-blur-[16px]">
              <div className="flex items-center gap-3">
                <button
                  onClick={() => {
                    setSelectedClass(null);
                    setActiveSubTab("simulados");
                  }}
                  className="w-9 h-9 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-[rgba(235,245,240,0.75)] hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-[18px] font-bold text-[#f2f7f4] tracking-[-0.015em]">
                    {selectedClass}
                  </h3>
                  <span className="text-[10.5px] uppercase bg-[rgba(52,211,153,0.12)] text-[#34d399] border border-[rgba(52,211,153,0.26)] px-2.5 py-0.5 rounded-full font-semibold">
                    {selectedClass === officialTurma ? "Oficial" : "Virtual"}
                  </span>
                  {selectedClass === activeTurma ? (
                    <span className="text-[10.5px] uppercase bg-[rgba(52,211,153,0.18)] text-[#6ee7b7] border border-[rgba(52,211,153,0.34)] px-2.5 py-0.5 rounded-full font-semibold inline-flex items-center gap-1">
                      <Star className="w-2.5 h-2.5 fill-current" />
                      Turma Ativa
                    </span>
                  ) : onSelectActiveTurma && (
                    <button
                      type="button"
                      onClick={() => onSelectActiveTurma(selectedClass)}
                      className="text-[10.5px] uppercase bg-white/[0.06] hover:bg-[rgba(52,211,153,0.16)] text-[rgba(235,245,240,0.75)] hover:text-[#34d399] border border-white/[0.1] hover:border-[rgba(52,211,153,0.3)] px-2.5 py-0.5 rounded-full font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <Star className="w-2.5 h-2.5" />
                      Definir como Ativa
                    </button>
                  )}
                </div>
              </div>

              <div className="inline-flex items-center gap-0.5 bg-white/[0.06] p-[3px] rounded-full border border-white/[0.07] self-start sm:self-auto">
                <button
                  onClick={() => setActiveSubTab("simulados")}
                  className={`flex items-center gap-1.5 px-3.5 h-[32px] rounded-full text-[12.5px] font-medium transition-all cursor-pointer ${
                    activeSubTab === "simulados"
                      ? "bg-white/[0.14] text-[#f2f7f4]"
                      : "text-[rgba(235,245,240,0.58)] hover:text-[#f2f7f4]"
                  }`}
                >
                  <ClipboardList className="w-3.5 h-3.5" />
                  Simulados
                </button>
                <button
                  onClick={() => setActiveSubTab("provas")}
                  className={`flex items-center gap-1.5 px-3.5 h-[32px] rounded-full text-[12.5px] font-medium transition-all cursor-pointer ${
                    activeSubTab === "provas"
                      ? "bg-white/[0.14] text-[#f2f7f4]"
                      : "text-[rgba(235,245,240,0.58)] hover:text-[#f2f7f4]"
                  }`}
                >
                  <Megaphone className="w-3.5 h-3.5" />
                  Avisos
                </button>
                <button
                  onClick={() => setActiveSubTab("alunos")}
                  className={`flex items-center gap-1.5 px-3.5 h-[32px] rounded-full text-[12.5px] font-medium transition-all cursor-pointer ${
                    activeSubTab === "alunos"
                      ? "bg-white/[0.14] text-[#f2f7f4]"
                      : "text-[rgba(235,245,240,0.58)] hover:text-[#f2f7f4]"
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  Alunos
                </button>
              </div>
            </div>
          )}

          {/* Room Content */}
          <div className={isExamActive ? "mt-0" : "mt-5"}>
            {activeSubTab === "simulados" ? (
              <StudentSimulados
                email={email}
                studentName={studentName}
                studentClass={selectedClass}
                isRoomContext={true}
                onExamActiveChange={handleExamActiveChange}
              />
            ) : activeSubTab === "provas" ? (
              <StudentAnnouncements
                studentEmail={email}
                studentName={studentName}
                studentTurma={selectedClass}
                teachers={teachers}
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {classmates.map((student) => (
                  <div
                    key={student.id}
                    className="flex items-center gap-3 p-4 rounded-[18px] border border-white/[0.08] bg-white/[0.045]"
                  >
                    <div className="w-10 h-10 rounded-full bg-[rgba(52,211,153,0.12)] border border-[rgba(52,211,153,0.24)] flex items-center justify-center font-bold text-[#34d399] shrink-0">
                      {student.nome_completo?.charAt(0).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <p className="text-[13.5px] font-semibold text-[#f2f7f4] truncate">
                        {student.nome_completo}
                      </p>
                      {student.numero_chamada && (
                        <p className="text-[11px] text-[rgba(235,245,240,0.5)]">
                          Nº Chamada: {student.numero_chamada}
                        </p>
                      )}
                    </div>
                  </div>
                ))}

                {classmates.length === 0 && (
                  <div className="col-span-full text-center py-8 text-[rgba(235,245,240,0.5)] text-[13px]">
                    Nenhum aluno encontrado nesta turma.
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal to Join Class */}
      {isJoinModalOpen && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fadeIn">
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            className="w-full max-w-md bg-[#121614]/95 border border-white/[0.1] rounded-[24px] p-6 shadow-2xl relative space-y-5"
          >
            <div>
              <h3 className="text-[18px] font-bold text-[#f2f7f4] flex items-center gap-2">
                <Key className="w-5 h-5 text-[#34d399]" />
                <span>Entrar em uma sala</span>
              </h3>
              <p className="text-[rgba(235,245,240,0.58)] text-[13px] mt-1.5 leading-relaxed">
                Digite o código de 4 dígitos gerado pelo seu professor para se conectar instantaneamente à sala virtual.
              </p>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await handleJoinClass(e);
              }}
              className="space-y-4"
            >
              <div className="space-y-1.5">
                <label
                  htmlFor="modal-join-code"
                  className="text-[11px] font-semibold text-[rgba(235,245,240,0.55)] uppercase tracking-[0.08em]"
                >
                  Código de Acesso
                </label>
                <div className="relative">
                  <Key className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-[rgba(235,245,240,0.4)]" />
                  <input
                    id="modal-join-code"
                    type="text"
                    maxLength={4}
                    placeholder="Ex: 4821"
                    value={joinCode}
                    onChange={(e) => {
                      setJoinCode(e.target.value.replace(/\D/g, ''));
                      if (joinError) setJoinError(null);
                    }}
                    className="w-full bg-white/[0.05] border border-white/[0.1] text-[#f2f7f4] text-[15px] font-bold rounded-[14px] pl-10 pr-4 py-3 focus:outline-none focus:border-[#34d399]/60 transition-colors tracking-[0.25em] text-center"
                    required
                    autoFocus
                  />
                </div>
              </div>

              {joinError && (
                <div className="p-3.5 rounded-[14px] bg-[rgba(255,69,58,0.1)] border border-[rgba(255,69,58,0.25)] text-[#ff6961] text-[12.5px] flex items-start gap-2.5 animate-fadeIn">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="font-medium leading-relaxed">{joinError}</span>
                </div>
              )}

              {joinSuccess && (
                <div className="p-3.5 rounded-[14px] bg-[rgba(52,211,153,0.1)] border border-[rgba(52,211,153,0.25)] text-[#34d399] text-[12.5px] flex items-start gap-2.5 animate-fadeIn">
                  <CheckCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="font-medium leading-relaxed">{joinSuccess}</span>
                </div>
              )}

              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setIsJoinModalOpen(false);
                    setJoinCode("");
                    setJoinError(null);
                    setJoinSuccess(null);
                  }}
                  className="flex-1 bg-white/[0.07] hover:bg-white/[0.12] text-[rgba(235,245,240,0.85)] font-semibold h-10 rounded-full text-[13px] transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={joining || joinCode.length !== 4}
                  className="flex-1 bg-[#34d399] disabled:bg-white/[0.08] text-[#04241a] disabled:text-white/35 font-bold h-10 rounded-full text-[13px] hover:brightness-105 transition-all disabled:cursor-not-allowed cursor-pointer flex items-center justify-center gap-1.5"
                >
                  {joining ? "Entrando..." : "Entrar na Sala"}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </div>
  );
}
