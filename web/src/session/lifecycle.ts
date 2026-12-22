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
  document.addEventListener("freeze", suspend, opts);
  document.addEventListener("resume", resume, opts);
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
  window.addEventListener("online", network, opts);
  const connection = (navigator as Navigator & { connection?: EventTarget })
    .connection;
  // Two different networks may both report the same transport type.
  connection?.addEventListener("change", network, opts);
  window.addEventListener("offline", network, opts);
  onUnmounted(() => {
    listeners.abort();
    cancelAnimationFrame(scheduled);
  });
  return resume;
}

export function useWakeLock(
  allowed: Ref<boolean>,
  transferring: Ref<boolean>,
  warn: (message: "wakeFailed") => void,
) {
  const enabled = ref(false);
  const held = ref(false);
  const supported = !!navigator.wakeLock;
  // The manual switch and active transfer share one foreground-only lock.
  watch(
    () => allowed.value && (enabled.value || transferring.value),
    async (want, _, cleanup) => {
      if (!supported || !want || document.hidden) return;
      let current = true;
      let handle: WakeLockSentinel | undefined;
      cleanup(() => {
        current = false;
        held.value = false;
        void handle?.release().catch(() => {});
      });
      try {
        handle = await navigator.wakeLock.request("screen");
        if (!current || document.hidden)
          return void handle.release().catch(() => {});
        if (handle.released) return warn("wakeFailed");
        held.value = true;
        handle.addEventListener(
          "release",
          () => {
            if (!current) return;
            held.value = false;
            if (!document.hidden) warn("wakeFailed");
          },
          { once: true },
        );
      } catch {
        if (current) warn("wakeFailed");
      }
    },
    { flush: "sync" },
  );
  return { enabled, supported, held };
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
