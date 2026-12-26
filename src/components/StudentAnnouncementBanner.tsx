import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Sparkles, ClipboardList, BookOpen, TrendingUp, ChevronRight, Trophy, Download } from 'lucide-react';
import { getStudentCertificates, StudentCertificateItem } from '../utils/weeklyRanking';

interface StudentAnnouncementBannerProps {
  onNavigate: (tab: 'wsm_athenas' | 'simulados' | 'caderno' | 'progresso' | 'mural' | 'conquistas') => void;
  userEmail?: string;
}

export default function StudentAnnouncementBanner({ onNavigate, userEmail }: StudentAnnouncementBannerProps) {
  const [slideIndex, setSlideIndex] = useState(0);
  const [userCerts, setUserCerts] = useState<StudentCertificateItem[]>([]);

  useEffect(() => {
    if (userEmail) {
      getStudentCertificates(userEmail)
        .then((certs) => {
          if (certs && certs.length > 0) {
            setUserCerts(certs);
          }
        })
        .catch(() => {});
    }
  }, [userEmail]);

  const latestCert = userCerts[0];

  const slides = useMemo(() => {
    const defaultSlides = [
      {
        id: 'athenas_ai',
        badge: 'TUTOR INTELIGENTE',
        iconUrl: 'https://res.cloudinary.com/dqx8p8orf/image/upload/f_auto/q_auto/gallery_image_20260927_114822-sem-mexer-em-mais-nada-nesse-boneco-mantenha-a-con-removebg-preview_3_ewaz6x.png',
        iconComponent: null,
        title: 'Athenas AI',
        subtitle: 'Tire dúvidas em tempo real, peça resumos de matérias e mapas de estudos com seu tutor de IA.',
        buttonText: 'Ir para o Athenas AI',
        targetTab: 'wsm_athenas' as const,
        accentColor: '#34d399',
        isGold: false
      },
      {
        id: 'simulados',
        badge: 'PROVAS & AVALIAÇÕES',
        iconUrl: null,
        iconComponent: ClipboardList,
        title: 'Simulados Online',
        subtitle: 'Pratique com simulados agendados por seus professores e receba gabarito com nota imediata.',
        buttonText: 'Ver Simulados',
        targetTab: 'simulados' as const,
        accentColor: '#34d399',
        isGold: false
      },
      {
        id: 'caderno',
        badge: 'ANOTAÇÕES OFICIAIS',
        iconUrl: null,
        iconComponent: BookOpen,
        title: 'Caderno Virtual de Biologia',
        subtitle: 'Escreva suas folhas de estudo e solicite carimbos e vistos pedagógicos dos professores.',
        buttonText: 'Abrir Caderno',
        targetTab: 'caderno' as const,
        accentColor: '#34d399',
        isGold: false
      },
      {
        id: 'progresso',
        badge: 'DESEMPENHO',
        iconUrl: null,
        iconComponent: TrendingUp,
        title: 'Minhas Métricas & Gráficos',
        subtitle: 'Acompanhe a evolução das suas notas, mapa de calor de presença e horas ativas de estudo.',
        buttonText: 'Ver Minhas Métricas',
        targetTab: 'progresso' as const,
        accentColor: '#34d399',
        isGold: false
      }
    ];

    if (latestCert) {
      const placeText =
        latestCert.place === 'gold'
          ? '1º Lugar (Ouro)'
          : latestCert.place === 'silver'
          ? '2º Lugar (Prata)'
          : '3º Lugar (Bronze)';
      return [
        {
          id: 'certificate_winner_slide',
          badge: 'CERTIFICADO DE RECONHECIMENTO',
          iconUrl: null,
          iconComponent: Trophy,
          title: `Parabéns! Você conquistou o ${placeText} no Ranking Semanal!`,
          subtitle: `Sua dedicação no ciclo ${latestCert.cycleRangeText} foi reconhecida! Clique para visualizar e baixar seu Certificado em PNG.`,
          buttonText: 'Baixar Certificado PNG',
          targetTab: 'conquistas' as const,
          accentColor: '#f2cd7e',
          isGold: true
        },
        ...defaultSlides
      ];
    }

    return defaultSlides;
  }, [latestCert]);

  // Auto rotation every 5 seconds
  useEffect(() => {
    const timer = setInterval(() => {
      setSlideIndex((prev) => (prev + 1) % slides.length);
    }, 5000);
    return () => clearInterval(timer);
  }, [slides.length]);

  const current = slides[slideIndex] || slides[0];
  const IconComp = current.iconComponent;
  const isGold = current.isGold;

  return (
    <div
      className="w-full rounded-[20px] border border-white/[0.08] p-[18px] sm:px-5 sm:py-[18px] font-sans relative overflow-hidden transition-all duration-300 backdrop-blur-[16px] select-none"
      style={{
        background: isGold
          ? 'linear-gradient(120deg, rgba(255,214,120,0.07), rgba(255,255,255,0.04) 55%)'
          : 'rgba(255,255,255,0.045)'
      }}
    >
      <AnimatePresence mode="wait">
        <motion.div
          key={current.id}
          initial={{ opacity: 0, x: 10 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -10 }}
          transition={{ duration: 0.25 }}
          className="flex flex-col sm:flex-row items-start sm:items-center gap-4 relative z-10"
        >
          {/* Icon Box */}
          <div
            className={`w-[46px] h-[46px] rounded-[14px] flex items-center justify-center shrink-0 border overflow-hidden ${
              isGold
                ? 'bg-[rgba(255,204,90,0.13)] border-[rgba(255,204,90,0.3)] text-[#ffd479]'
                : 'bg-[rgba(52,211,153,0.12)] border-[rgba(52,211,153,0.26)] text-[#34d399]'
            }`}
          >
            {current.iconUrl ? (
              <img
                src={current.iconUrl}
                alt="Mascote Athenas"
                className="w-9 h-9 object-contain select-none"
                referrerPolicy="no-referrer"
              />
            ) : IconComp ? (
              <IconComp className="w-[22px] h-[22px] stroke-[1.8]" />
            ) : (
              <Sparkles className="w-[22px] h-[22px] stroke-[1.8]" />
            )}
          </div>

          {/* Copy */}
          <div className="flex-1 min-w-0">
            <div
              className={`text-[10.5px] font-bold tracking-[0.1em] uppercase ${
                isGold ? 'text-[#e8c877]' : 'text-[#34d399]'
              }`}
            >
              {current.badge}
            </div>
            <h2
              onClick={() => onNavigate(current.targetTab)}
              className="mt-1 text-[17px] font-bold tracking-[-0.015em] leading-[1.3] text-[#f2f7f4] hover:opacity-90 transition-opacity cursor-pointer"
            >
              {current.title}
            </h2>
            <p className="mt-1 text-[13px] leading-[1.5] text-[rgba(235,245,240,0.58)] max-w-2xl">
              {current.subtitle}
            </p>
          </div>

          {/* Action + Dots */}
          <div className="flex flex-row sm:flex-col items-center sm:items-end justify-between w-full sm:w-auto gap-3 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-white/[0.06]">
            <button
              type="button"
              onClick={() => onNavigate(current.targetTab)}
              className={`inline-flex items-center gap-1.5 h-[38px] px-4 rounded-full text-[13px] font-bold transition-all active:scale-[0.97] cursor-pointer whitespace-nowrap ${
                isGold
                  ? 'bg-[#f2cd7e] hover:brightness-105 text-[#241a05]'
                  : 'bg-[#34d399] hover:brightness-105 text-[#04241a]'
              }`}
            >
              {isGold && <Download className="w-[15px] h-[15px] stroke-[2.2]" />}
              <span>{current.buttonText}</span>
              {!isGold && <ChevronRight className="w-4 h-4 stroke-[2.4]" />}
            </button>

            <div className="flex items-center gap-[5px]">
              {slides.map((s, idx) => {
                const active = slideIndex === idx;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSlideIndex(idx)}
                    className={`h-[6px] rounded-full transition-all cursor-pointer ${
                      active
                        ? `w-4 ${s.isGold ? 'bg-[#f2cd7e]' : 'bg-[#34d399]'}`
                        : 'w-[6px] bg-white/[0.22] hover:bg-white/[0.4]'
                    }`}
                    aria-label={`Slide ${idx + 1}`}
                  />
                );
              })}
            </div>
          </div>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
