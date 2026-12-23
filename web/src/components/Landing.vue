<script setup lang="ts">
import { ArrowRight, Clock, ShieldCheck, Users } from "lucide-vue-next";
import LandingBubbles from "./LandingBubbles.vue";
import LandingRings from "./LandingRings.vue";

defineProps<{ joining: boolean }>();
defineEmits<{ start: [] }>();
// No room marker in storage or history. A reload can also be an idle home page.
const reloaded =
  ("wasDiscarded" in document && document.wasDiscarded) ||
  (
    performance.getEntriesByType("navigation")[0] as
      PerformanceNavigationTiming | undefined
  )?.type === "reload";
</script>

<template>
  <section class="landing">
    <LandingBubbles class="bubbles" />
    <LandingRings class="rings" />
    <div class="intro">
      <div class="eyebrow">PIANYU / PRIVATE CHAT</div>
      <h1>
        <template v-if="joining">{{ $t("join") }}</template>
        <template v-else
          >{{ $t("headlineOne") }}{{ $i18n.locale === "en" ? " " : "" }}<br />{{
            $t("headlineTwo")
          }}</template
        ><span>{{ $t("period") }}</span>
      </h1>
      <p v-if="joining">{{ $t("trust") }}<br />{{ $t("joinHint") }}</p>
      <p v-else-if="reloaded" role="status">{{ $t("reloadHint") }}</p>
      <template v-else>
        <p class="day-copy">{{ $t("dayCopy") }}</p>
        <p class="night-copy">{{ $t("nightOne") }}<br />{{ $t("nightTwo") }}</p>
      </template>
      <button type="button" class="primary create" @click="$emit('start')">
        {{ $t(joining ? "joinChat" : "create")
        }}<ArrowRight aria-hidden="true" />
      </button>
      <div class="facts">
        <span><ShieldCheck aria-hidden="true" />{{ $t("encrypted") }}</span>
        <span><Users aria-hidden="true" />{{ $t("two") }}</span>
        <span><Clock aria-hidden="true" />{{ $t("duration") }}</span>
      </div>
    </div>
  </section>
</template>

<style scoped>
.landing {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  text-align: center;
  width: 100%;
  margin: auto;
  padding: 24px 16px 48px;
}
.intro {
  min-width: 0;
  max-width: 100%;
}
.bubbles {
  display: block;
  width: min(100%, 448px, 54svh);
  height: auto;
  overflow: visible;
  margin-bottom: clamp(20px, 4vh, 40px);
}
.rings,
.eyebrow,
.night-copy,
h1 br {
  display: none;
}
h1 {
  margin: 0;
  font-size: clamp(2rem, 5vw, 4rem);
  font-weight: 750;
  line-height: 1.18;
  letter-spacing: -0.048em;
  text-indent: 0.65em;
  text-wrap: balance;
}
h1:lang(en) {
  text-indent: 0;
}
h1 span,
.facts svg {
  color: var(--accent);
}
p {
  margin: 16px auto 32px;
  font-size: clamp(1rem, 1.45vw, 1.2rem);
  line-height: 1.65;
  color: var(--muted);
  letter-spacing: 0.01em;
  text-wrap: balance;
}
.create {
  display: inline-flex;
  font-size: 1.0625rem;
  min-width: min(100%, 288px);
  min-height: 60px;
  gap: 24px;
  border-radius: 48px;
  box-shadow:
    inset 0 1px 0 #ffffff38,
    0 2px 4px #00483918,
    0 12px 24px -8px #00664f55;
}
.create svg {
  width: 21px;
  height: 21px;
}
@media (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference) {
  .create svg {
    transition: transform 160ms ease-out;
  }
  .create:hover svg {
    transform: translateX(3px);
  }
}
.facts,
.facts span {
  display: flex;
  align-items: center;
  gap: 8px;
}
.facts {
  justify-content: center;
  flex-wrap: wrap;
  gap: 16px 24px;
  margin-top: 28px;
  color: var(--muted);
  font-size: 15px;
  font-weight: 500;
}
.facts span {
  white-space: nowrap;
}
.facts svg {
  width: 18px;
  height: 18px;
}
.facts span + span::before {
  content: "";
  height: 14px;
  border-left: 1px solid #c5d9d1;
  margin-right: 16px;
}
html[data-theme="dark"] .landing {
  display: grid;
  grid-template-columns: 42% 58%;
  width: min(86%, 1264px);
  text-align: left;
  padding: 56px 0;
}
html[data-theme="dark"] .bubbles,
html[data-theme="dark"] .day-copy,
html[data-theme="dark"] .facts span + span::before {
  display: none;
}
html[data-theme="dark"] .rings {
  display: block;
  order: 1;
  width: 100%;
  height: auto;
  background: radial-gradient(closest-side, #48dfb818, transparent);
}
html[data-theme="dark"] .eyebrow {
  display: flex;
  align-items: center;
  gap: 12px;
  font:
    600 12px/1.6 Consolas,
    monospace;
  letter-spacing: 0.18em;
  color: var(--accent);
}
.eyebrow::before {
  content: "";
  width: 32px;
  border-top: 2px solid;
}
html[data-theme="dark"] h1 {
  font-size: clamp(48px, 5.7vw, 88px);
  font-weight: 700;
  letter-spacing: -0.055em;
  line-height: 1.22;
  margin: 24px 0 20px;
  text-indent: 0;
}
html[data-theme="dark"] h1 br {
  display: inline;
}
html[data-theme="dark"] .night-copy {
  display: block;
}
html[data-theme="dark"] p {
  font-size: 18px;
  line-height: 1.7;
  color: #b8c9ca;
  margin: 0 0 36px;
  letter-spacing: normal;
}
html[data-theme="dark"] .create {
  border-radius: 12px;
  justify-content: space-between;
  min-width: min(100%, 268px);
  min-height: 56px;
  padding-inline: 28px;
  box-shadow:
    inset 0 1px #ffffff85,
    0 8px 28px -12px #55e8bc55;
}
html[data-theme="dark"] .facts {
  justify-content: start;
  font-size: 14px;
  gap: 16px;
  margin-top: 36px;
}
@media (max-width: 900px) {
  html[data-theme="dark"] .landing {
    width: 92%;
    grid-template-columns: 46% 54%;
  }
  html[data-theme="dark"] .facts {
    gap: 12px;
    font-size: 13px;
  }
}
@media (max-width: 767px) {
  .landing {
    padding-inline: 12px;
  }
  .bubbles {
    width: min(100%, 44svh);
  }
  h1 {
    font-size: clamp(1.75rem, 8.6vw, 3rem);
    text-indent: 0;
  }
  p {
    max-width: 20em;
  }
  .facts {
    gap: 12px;
    font-size: 13px;
  }
  .facts span {
    gap: 4px;
  }
  .facts span + span::before {
    display: none;
  }
  html[data-theme="dark"] .landing {
    display: flex;
    width: 100%;
    padding: 20px 0 36px;
    text-align: center;
  }
  html[data-theme="dark"] .rings {
    order: 0;
    width: min(96%, 416px, 52vh);
  }
  html[data-theme="dark"] .intro {
    padding-inline: 12px;
  }
  html[data-theme="dark"] .eyebrow,
  html[data-theme="dark"] h1 br {
    display: none;
  }
  html[data-theme="dark"] h1 {
    font-size: clamp(28px, 8.5vw, 48px);
    margin: 12px 0;
  }
  html[data-theme="dark"] p {
    font-size: 16px;
    margin: 16px auto 24px;
  }
  html[data-theme="dark"] .create {
    min-width: min(100%, 256px);
  }
  html[data-theme="dark"] .facts {
    justify-content: center;
    margin-top: 24px;
  }
}
@media (max-width: 375px) {
  .facts svg {
    width: 16px;
    height: 16px;
  }
}
@media (max-width: 767px) and (max-height: 680px) {
  .landing,
  html[data-theme="dark"] .landing {
    padding-block: 8px 16px;
  }
  html[data-theme="dark"] .rings {
    width: min(90%, 40svh);
  }
  .facts,
  html[data-theme="dark"] .facts {
    margin-top: 16px;
  }
  p,
  html[data-theme="dark"] p {
    margin-block: 12px 18px;
  }
}
@media (min-width: 560px) and (max-height: 500px) {
  .landing,
  html[data-theme="dark"] .landing {
    display: grid;
    grid-template-columns: 40% minmax(0, 1fr);
    width: 100%;
    padding: 12px;
    text-align: center;
  }
  .bubbles,
  html[data-theme="dark"] .rings {
    order: 0;
    width: min(100%, 54svh);
    margin: auto;
  }
  html[data-theme="dark"] .eyebrow,
  html[data-theme="dark"] h1 br {
    display: none;
  }
  h1,
  html[data-theme="dark"] h1 {
    font-size: 1.7rem;
    margin: 0;
    text-indent: 0;
  }
  p,
  html[data-theme="dark"] p {
    font-size: 0.94rem;
    margin: 8px auto 14px;
  }
  .create,
  html[data-theme="dark"] .create {
    min-height: 46px;
    min-width: min(100%, 236px);
  }
  .facts,
  html[data-theme="dark"] .facts {
    margin-top: 12px;
    justify-content: center;
    gap: 10px;
    font-size: 0.8rem;
  }
  .facts span + span::before {
    display: none;
  }
}
</style>
