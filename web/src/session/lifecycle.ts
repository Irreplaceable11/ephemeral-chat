import { onUnmounted, ref, watch, type Ref } from "vue";

export function usePageLifecycle(
  hide: () => void,
  check: () => void,
  exit: () => void,
  network: () => void,
) {
  const listeners = new AbortController();
  const opts = { signal: listeners.signal };
  let scheduled = 0;
  function resume() {
    if (scheduled || document.hidden) return;
    scheduled = requestAnimationFrame(() => {
      scheduled = 0;
      if (!document.hidden) check();
    });
  }
  function suspend() {
    cancelAnimationFrame(scheduled);
    scheduled = 0;
    hide();
  }
  document.addEventListener(
    "visibilitychange",
    () => (document.hidden ? suspend() : resume()),
    opts,
  );
  window.addEventListener(
    "pagehide",
    (e) => (e.persisted ? suspend() : exit()),
    opts,
  );
  window.addEventListener(
    "pageshow",
    (e) => {
      if (e.persisted) resume();
    },
    opts,
  );
  window.addEventListener("online", resume, opts);
  window.addEventListener("offline", network, opts);
  onUnmounted(() => {
    listeners.abort();
    cancelAnimationFrame(scheduled);
  });
  return resume;
}

export function useWakeLock(
  allowed: Ref<boolean>,
  warn: (message: "wakeFailed") => void,
) {
  const enabled = ref(false);
  const supported = !!navigator.wakeLock;
  watch(
    [enabled, allowed],
    async ([want, visible], _, cleanup) => {
      if (!supported || !want || !visible) return;
      let current = true;
      let handle: WakeLockSentinel | undefined;
      cleanup(() => {
        current = false;
        void handle?.release().catch(() => {});
      });
      try {
        handle = await navigator.wakeLock.request("screen");
        if (!current) return void handle.release().catch(() => {});
        handle.addEventListener(
          "release",
          () => {
            if (current && !document.hidden) warn("wakeFailed");
          },
          { once: true },
        );
      } catch {
        if (current) warn("wakeFailed");
      }
    },
    { flush: "sync" },
  );
  return { enabled, supported };
}

export function useViewport(
  root: Ref<HTMLElement | null>,
  restore: () => void,
) {
  const viewport = window.visualViewport;
  const listeners = new AbortController();
  let frame = 0;
  function schedule() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const el = root.value;
      if (!el) return;
      const focused = document.activeElement instanceof HTMLTextAreaElement;
      if (
        focused &&
        viewport &&
        Math.abs(viewport.scale - 1) < 0.02 &&
        viewport.height < window.innerHeight
      ) {
        el.style.top = viewport.offsetTop + "px";
        el.style.height = viewport.height + "px";
      } else {
        el.style.top = el.style.height = "";
        if (!viewport && focused)
          document.activeElement?.scrollIntoView({ block: "nearest" });
      }
      restore();
    });
  }
  for (const event of ["resize", "focusin", "focusout"])
    window.addEventListener(event, schedule, { signal: listeners.signal });
  for (const event of ["resize", "scroll"])
    viewport?.addEventListener(event, schedule, { signal: listeners.signal });
  onUnmounted(() => {
    listeners.abort();
    cancelAnimationFrame(frame);
  });
}
