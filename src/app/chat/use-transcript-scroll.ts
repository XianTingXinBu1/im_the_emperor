import { useLayoutEffect, useRef } from 'react';

export function useTranscriptScroll() {
  const transcript = useRef<HTMLDivElement>(null);
  const messages = useRef<HTMLOListElement>(null);

  useLayoutEffect(() => {
    const log = transcript.current;
    const list = messages.current;
    if (!log || !list) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const bottom = () => Math.max(0, log.scrollHeight - log.clientHeight);
    let frame = 0;
    let touchY: number | undefined;
    log.scrollTop = bottom();
    let trackedTop = log.scrollTop;
    log.dataset.followLatest = 'true';

    function stopFrame() {
      cancelAnimationFrame(frame);
      frame = 0;
    }

    const syncUserScroll = () => {
      const top = log.scrollTop;
      const limit = bottom();
      // Ignore our own animation and the browser clamping the offset when content shrinks.
      if (top === Math.min(trackedTop, limit)) return;
      trackedTop = top;
      const atBottom = limit - top <= 2;
      log.dataset.followLatest = String(atBottom);
      if (!atBottom) stopFrame();
    };

    const follow = () => {
      frame = 0;
      if (!log.clientHeight || log.dataset.followLatest === 'false') return;
      syncUserScroll();
      if (log.dataset.followLatest === 'false') return;

      const gap = bottom() - log.scrollTop;
      const step = Math.min(Math.max(1, log.clientHeight * 0.18), Math.max(1, gap * 0.22));
      log.scrollTop += reducedMotion.matches || gap <= 2 ? gap : step;
      trackedTop = log.scrollTop;
      if (bottom() - trackedTop > 1) frame = requestAnimationFrame(follow);
    };

    const pauseFollow = () => {
      if (!bottom()) return;
      log.dataset.followLatest = 'false';
      stopFrame();
    };
    const resumeAtBottom = () => {
      if (bottom() - log.scrollTop <= 2) log.dataset.followLatest = 'true';
    };
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) pauseFollow();
      if (event.deltaY > 0) resumeAtBottom();
    };
    const onTouchStart = (event: TouchEvent) => { touchY = event.touches[0]?.clientY; };
    const onTouchMove = (event: TouchEvent) => {
      const currentY = event.touches[0]?.clientY;
      if (touchY !== undefined && currentY !== undefined) {
        if (currentY > touchY) pauseFollow();
        if (currentY < touchY) resumeAtBottom();
      }
      touchY = currentY;
    };

    const observer = new ResizeObserver(() => {
      if (!frame && log.clientHeight && log.dataset.followLatest === 'true' && bottom() - log.scrollTop > 1) {
        frame = requestAnimationFrame(follow);
      }
    });
    observer.observe(log);
    observer.observe(list);
    log.addEventListener('scroll', syncUserScroll, { passive: true });
    log.addEventListener('wheel', onWheel, { passive: true });
    log.addEventListener('touchstart', onTouchStart, { passive: true });
    log.addEventListener('touchmove', onTouchMove, { passive: true });
    return () => {
      stopFrame();
      observer.disconnect();
      log.removeEventListener('scroll', syncUserScroll);
      log.removeEventListener('wheel', onWheel);
      log.removeEventListener('touchstart', onTouchStart);
      log.removeEventListener('touchmove', onTouchMove);
    };
  }, []);

  return { transcript, messages };
}
