import React, { useLayoutEffect, useMemo, useRef } from 'react';
import AthenasMarkdownRenderer from './AthenasMarkdownRenderer';
import { WebSource } from '../utils/tavilyAgent';

interface AthenasAnimatedMarkdownProps {
  content: string;
  sources?: WebSource[];
  onSelectSource?: (source: WebSource) => void;
  animate: boolean;
  onComplete?: () => void;
  onTick?: () => void;
}

interface RevealStep {
  el: HTMLElement;
  isBlock?: boolean;
  ancestors: HTMLElement[];
}

const ATOMIC_SELECTOR = [
  '.katex',
  '.katex-display',
  '.athenas-search-step-badge',
  'pre',
  'button',
  'img',
  'svg',
  'input',
  'hr'
].join(',');

const BLOCK_TAGS = new Set([
  'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'P', 'LI', 'BLOCKQUOTE', 'TR', 'HR'
]);

const MemoMarkdown = React.memo(
  ({
    content,
    sources,
    onSelectSource
  }: {
    content: string;
    sources?: WebSource[];
    onSelectSource?: (source: WebSource) => void;
  }) => (
    <AthenasMarkdownRenderer
      content={content}
      sources={sources}
      onSelectSource={onSelectSource}
    />
  )
);
MemoMarkdown.displayName = 'MemoMarkdown';

const AthenasAnimatedMarkdown = React.memo(function AthenasAnimatedMarkdown({
  content,
  sources,
  onSelectSource,
  animate,
  onComplete,
  onTick
}: AthenasAnimatedMarkdownProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onCompleteRef = useRef(onComplete);
  const onTickRef = useRef(onTick);
  const stableSources = useMemo(() => sources, [sources]);

  onCompleteRef.current = onComplete;
  onTickRef.current = onTick;

  useLayoutEffect(() => {
    if (!animate) return;
    const root = containerRef.current;
    if (!root) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      onCompleteRef.current?.();
      return;
    }

    let rafId = 0;
    let finishTimer = 0;
    let cancelled = false;

    const hiddenAncestorsSet = new Set<HTMLElement>();
    const steps: RevealStep[] = [];

    const collectAncestors = (node: Node): HTMLElement[] => {
      const list: HTMLElement[] = [];
      let cur = node.parentElement;
      while (cur && cur !== root) {
        if (hiddenAncestorsSet.has(cur)) {
          list.push(cur);
        }
        cur = cur.parentElement;
      }
      return list;
    };

    const isDirectContentChild = (el: HTMLElement) =>
      Boolean(el.parentElement && el.parentElement.classList.contains('athenas-markdown-content'));

    const markHidden = (el: HTMLElement) => {
      if (el === root || el.classList.contains('athenas-markdown-content')) return;
      el.classList.add('athenas-anim-block-hidden');
      hiddenAncestorsSet.add(el);
    };

    const processNode = (node: Node) => {
      if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as HTMLElement;
        if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE') return;

        // Atomic widgets (formulas, search pills, code blocks, source pills, icons, dividers)
        if (el.matches(ATOMIC_SELECTOR)) {
          const ancestors = collectAncestors(el);
          el.classList.add('athenas-anim-token');
          if (el.tagName === 'HR' || el.tagName === 'PRE' || el.classList.contains('athenas-search-step-badge')) {
            el.classList.add('athenas-anim-block-hidden');
            steps.push({ el, isBlock: true, ancestors });
          } else {
            steps.push({ el, isBlock: false, ancestors });
          }
          return;
        }

        // Full code-block card wrapper
        if (el.tagName === 'DIV' && el.querySelector(':scope > div > pre, :scope > div > div > pre')) {
          const ancestors = collectAncestors(el);
          el.classList.add('athenas-anim-block-hidden');
          steps.push({ el, isBlock: true, ancestors });
          return;
        }

        // Collapse top-level blocks (and table rows / list items) until wave reaches them
        if (
          BLOCK_TAGS.has(el.tagName) ||
          (el.tagName === 'DIV' && isDirectContentChild(el)) ||
          el.tagName === 'UL' ||
          el.tagName === 'OL' ||
          el.tagName === 'TABLE'
        ) {
          markHidden(el);
        }

        const children = Array.from(el.childNodes);
        for (const child of children) {
          processNode(child);
        }
        return;
      }

      if (node.nodeType === Node.TEXT_NODE) {
        const rawText = node.textContent || '';
        if (!rawText || !rawText.trim()) return;

        const parent = node.parentElement;
        if (!parent) return;

        const ancestors = collectAncestors(node);
        const fragment = document.createDocumentFragment();

        // Group by word so typography, kerning, ligatures, and wrapping stay 100% native
        // with zero layout shift while the soft fade wave glides continuously across the text
        const tokens = rawText.split(/(\s+)/);
        for (const token of tokens) {
          if (!token) continue;
          if (/^\s+$/.test(token)) {
            fragment.appendChild(document.createTextNode(token));
            continue;
          }

          const span = document.createElement('span');
          span.className = 'athenas-anim-token';
          span.textContent = token;
          fragment.appendChild(span);
          steps.push({ el: span, isBlock: false, ancestors });
        }

        parent.replaceChild(fragment, node);
      }
    };

    const initialChildren = Array.from(root.childNodes);
    for (const child of initialChildren) {
      processNode(child);
    }

    if (steps.length === 0) {
      hiddenAncestorsSet.forEach((el) => el.classList.remove('athenas-anim-block-hidden'));
      onCompleteRef.current?.();
      return;
    }

    // Smooth, adaptive duration so short replies feel graceful and long replies never drag:
    // ~36ms/word for short answers, scaling smoothly up to ~5.2s max total reveal
    const totalSteps = steps.length;
    const minDuration = Math.min(totalSteps * 42, 1600);
    const idealDuration = Math.min(5200, Math.max(minDuration, totalSteps * 28));
    const stepMs = idealDuration / totalSteps;

    const revealAncestors = (ancestors: HTMLElement[]) => {
      let revealedAny = false;
      for (let k = ancestors.length - 1; k >= 0; k--) {
        const anc = ancestors[k];
        if (anc.classList.contains('athenas-anim-block-hidden')) {
          anc.classList.remove('athenas-anim-block-hidden');
          anc.classList.add('athenas-anim-block-visivel');
          revealedAny = true;
        }
      }
      return revealedAny;
    };

    let revealedCount = 0;
    let startTime = 0;
    let lastScrollTime = 0;

    // Reveal the very first block immediately on frame 0 so there is zero blank flash
    // right as "Gerando Resposta" fades out
    const firstBlock = steps[0];
    revealAncestors(firstBlock.ancestors);
    if (firstBlock.isBlock) {
      firstBlock.el.classList.remove('athenas-anim-block-hidden');
      firstBlock.el.classList.add('athenas-anim-block-visivel');
    } else {
      firstBlock.el.classList.add('visivel');
    }
    revealedCount = 1;

    const frame = (now: number) => {
      if (cancelled) return;
      if (!startTime) startTime = now;

      const elapsed = now - startTime;
      const targetCount = Math.min(totalSteps, Math.floor(elapsed / stepMs) + 1);
      let blockOpened = false;

      while (revealedCount < targetCount) {
        const step = steps[revealedCount];
        if (revealAncestors(step.ancestors)) {
          blockOpened = true;
        }
        if (step.isBlock) {
          step.el.classList.remove('athenas-anim-block-hidden');
          step.el.classList.add('athenas-anim-block-visivel');
          blockOpened = true;
        } else {
          step.el.classList.add('visivel');
        }
        revealedCount += 1;
      }

      if (blockOpened && now - lastScrollTime > 120) {
        lastScrollTime = now;
        onTickRef.current?.();
      }

      if (revealedCount < totalSteps) {
        rafId = window.requestAnimationFrame(frame);
      } else {
        hiddenAncestorsSet.forEach((el) => el.classList.remove('athenas-anim-block-hidden'));
        onTickRef.current?.();
        // Wait for the final token's 0.36s fade+focus transition to complete cleanly
        // before swapping back to the pristine static markdown tree
        finishTimer = window.setTimeout(() => {
          if (!cancelled) {
            onCompleteRef.current?.();
          }
        }, 380);
      }
    };

    rafId = window.requestAnimationFrame(frame);

    return () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      if (finishTimer) window.clearTimeout(finishTimer);
    };
  }, [animate, content]);

  if (!animate) {
    return (
      <MemoMarkdown
        key="static"
        content={content}
        sources={stableSources}
        onSelectSource={onSelectSource}
      />
    );
  }

  return (
    <div key="anim" ref={containerRef} className="w-full">
      <MemoMarkdown
        content={content}
        sources={stableSources}
        onSelectSource={onSelectSource}
      />
    </div>
  );
});

export default AthenasAnimatedMarkdown;
