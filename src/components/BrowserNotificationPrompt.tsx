import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Bell, BellOff, BellRing, X } from 'lucide-react';
import {
  isNotificationSupported,
  getNotificationPermission,
  requestNotificationPermission,
  sendBrowserNotification
} from '../utils/browserNotifications';

interface BrowserNotificationPromptProps {
  userRole?: 'student' | 'teacher';
  compact?: boolean;
}

export default function BrowserNotificationPrompt({
  userRole = 'student',
  compact = false
}: BrowserNotificationPromptProps) {
  const [permission, setPermission] = useState<NotificationPermission>('default');
  const [isSupported, setIsSupported] = useState(true);
  const [testSent, setTestSent] = useState(false);
  const [isBannerDismissed, setIsBannerDismissed] = useState(() => {
    try {
      return typeof window !== 'undefined' && localStorage.getItem('wsm_dismissed_browser_push_banner') === 'true';
    } catch {
      return false;
    }
  });

  const handleDismissBanner = () => {
    setIsBannerDismissed(true);
    try {
      localStorage.setItem('wsm_dismissed_browser_push_banner', 'true');
    } catch (e) {
      console.error('Failed to save notification banner dismissal:', e);
    }
  };

  useEffect(() => {
    const supported = isNotificationSupported();
    setIsSupported(supported);
    if (supported) {
      setPermission(getNotificationPermission());
    }
  }, []);

  const handleEnable = async () => {
    const perm = await requestNotificationPermission();
    setPermission(perm);
    if (perm === 'granted') {
      sendBrowserNotification('Notificações Ativadas com Sucesso!', {
        body: 'Você receberá pop-ups do navegador para novos avisos, simulados e mensagens da escola em tempo real.',
        tag: 'welcome-notif'
      });
      setTestSent(true);
      setTimeout(() => setTestSent(false), 4000);
    }
  };

  const handleTestNotification = async () => {
    const success = await sendBrowserNotification('Teste de Notificação Pop-up Athenas', {
      body: `Esta é uma notificação do navegador para ${userRole === 'student' ? 'alunos' : 'professores'}. O sistema está pronto para enviar avisos em tempo real!`,
      tag: `test-${Date.now()}`
    });
    if (success) {
      setTestSent(true);
      setTimeout(() => setTestSent(false), 4000);
    }
  };

  if (!isSupported) {
    return null;
  }

  // Compact Header Badge mode
  if (compact) {
    return (
      <div className="flex items-center gap-2">
        {permission === 'granted' ? (
          <button
            type="button"
            onClick={handleTestNotification}
            className="px-3 py-1 rounded-full bg-[rgba(52,199,89,0.14)] border border-[rgba(52,199,89,0.28)] text-[#34c759] hover:bg-[rgba(52,199,89,0.22)] text-[11px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
            title="Clique para testar a notificação pop-up no seu navegador"
          >
            <BellRing className="w-3.5 h-3.5" />
            <span>Push ativo</span>
            {testSent && <span className="font-semibold ml-0.5">· Enviado</span>}
          </button>
        ) : permission === 'denied' ? (
          <div className="px-3 py-1 rounded-full bg-[rgba(255,69,58,0.14)] border border-[rgba(255,69,58,0.26)] text-[#ff6961] text-[11px] font-medium flex items-center gap-1.5">
            <BellOff className="w-3.5 h-3.5" />
            <span>Push bloqueado</span>
          </div>
        ) : (
          <button
            type="button"
            onClick={handleEnable}
            className="px-3 py-1 rounded-full bg-[#34c759] hover:bg-[#3ee066] text-[#04150a] text-[11px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Bell className="w-3.5 h-3.5" />
            <span>Ativar notificações</span>
          </button>
        )}
      </div>
    );
  }

  // Full Banner Mode (for Dashboard)
  if (permission === 'granted' || isBannerDismissed) {
    return null;
  }

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -8 }}
        className="max-w-[920px] mx-auto w-full p-4 sm:p-5 rounded-[20px] bg-white/[0.055] border border-white/[0.06] backdrop-blur-[18px] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 font-sans"
      >
        <div className="flex items-start gap-3.5 min-w-0">
          <div className="w-10 h-10 rounded-[13px] bg-[rgba(52,199,89,0.16)] border border-[rgba(52,199,89,0.26)] flex items-center justify-center text-[#34c759] shrink-0">
            <BellRing className="w-5 h-5 stroke-[1.9]" />
          </div>
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h4 className="text-[14px] font-semibold text-[#f5f5f7]">
                Ativar notificações do navegador
              </h4>
              <span className="px-2 py-0.5 bg-[rgba(52,199,89,0.14)] text-[#34c759] text-[10.5px] font-semibold rounded-full border border-[rgba(52,199,89,0.24)]">
                Tempo real
              </span>
            </div>
            <p className="text-[13px] text-[rgba(235,235,245,0.62)] leading-relaxed max-w-2xl">
              Receba avisos instantâneos na tela para novos simulados, comunicados da coordenação e mensagens do professor — mesmo com a aba fechada.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
          <button
            type="button"
            onClick={handleEnable}
            className="flex-1 sm:flex-initial px-4 h-9 bg-[#34c759] hover:bg-[#3ee066] active:scale-[0.98] text-[#04150a] font-semibold rounded-full text-[13px] inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer"
          >
            <Bell className="w-3.5 h-3.5 stroke-[2.2]" />
            <span>Permitir</span>
          </button>

          <button
            type="button"
            onClick={handleDismissBanner}
            className="w-9 h-9 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-[rgba(235,235,245,0.65)] hover:text-[#f5f5f7] inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
            title="Fechar aviso de notificações"
            aria-label="Fechar aviso de notificações"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
