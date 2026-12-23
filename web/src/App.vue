<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import {
  ArrowRight,
  CircleHelp,
  Clock3,
  Copy,
  Eye,
  EyeOff,
  Info,
  Languages,
  ChevronDown,
  LockKeyhole,
  LogOut,
  QrCode,
  RefreshCw,
  Share2,
  ShieldCheck,
  Sun,
  Users,
  WifiOff,
} from "lucide-vue-next";
import QRCode from "qrcode";
import Conversation from "./components/Conversation.vue";
import SafetyCode from "./components/SafetyCode.vue";
import Landing from "./components/Landing.vue";
import ThemePicker from "./components/ThemePicker.vue";
import Sheet from "./components/Sheet.vue";
import { useViewport } from "./session/lifecycle";
import { useRoom } from "./session/useRoom";

import { language } from "./i18n";
const props = defineProps<{
  gone: boolean;
  invite: string;
  takeSecret: () => string;
}>();
const room = useRoom(props.invite, props.takeSecret);
if (props.gone) room.finish("gone");
const {
  phase,
  ending,
  link,
  epoch,
  safetyCode,
  limits,
  masked,
  notice,
  seconds,
  grace,
  live,
  active,
  canText,
  queuePaused,
  enabled,
  supported,
  warn,
  post,
  finish,
  start,
} = room;
const root = ref<HTMLElement | null>(null);
const conversation = ref<InstanceType<typeof Conversation>>();
const qr = ref<HTMLCanvasElement>();
const field = ref<HTMLInputElement>();
const shown = ref(false);
const modal = ref<"" | "exit" | "qr" | "help" | "details">("");

const title = computed(() =>
  masked.value && phase.value !== "offline" ? "checking" : phase.value,
);
const canShare = computed(
  () =>
    !!link.value &&
    typeof navigator.share === "function" &&
    (!navigator.canShare || navigator.canShare({ url: link.value })),
);
const reveal = computed(
  () => live.value && !masked.value && phase.value !== "offline",
);
const countdown = computed(
  () =>
    String(Math.floor(seconds.value / 60)).padStart(2, "0") +
    ":" +
    String(seconds.value % 60).padStart(2, "0"),
);
const seenChat = ref(false);
useViewport(root, () => conversation.value?.restore());
watch(active, (value) => {
  if (value) seenChat.value = true;
});
watch(
  [phase, masked, epoch],
  () => {
    shown.value = false;
    if (modal.value !== "exit" || !live.value) modal.value = "";
    if (qr.value) qr.value.width = qr.value.height = 0;
  },
  { flush: "sync" },
);
async function copyLink() {
  if (!link.value || !reveal.value) return;
  try {
    await navigator.clipboard.writeText(link.value);
    if (link.value && reveal.value) warn("copied");
  } catch {
    if (!link.value || !reveal.value) return;
    shown.value = true;
    await nextTick();
    field.value?.select();
    warn("copyManually");
  }
}
async function share() {
  if (!canShare.value || !reveal.value) return;
  try {
    await navigator.share({ url: link.value });
  } catch (e) {
    if (
      link.value &&
      reveal.value &&
      !(e instanceof DOMException && e.name === "AbortError")
    )
      warn("shareFailed");
  }
}
async function showQr() {
  modal.value = "qr";
  await nextTick();
  if (!qr.value || !link.value || !reveal.value) return;
  try {
    await QRCode.toCanvas(qr.value, link.value, { width: 360 });
  } catch {
    modal.value = "";
    warn("qrFailed");
  }
}
</script>

<template>
  <main
    ref="root"
    class="shell"
    :class="{ live }"
    @dragover.prevent
    @drop.prevent
  >
    <header class="topbar">
      <div class="brand">
        <svg viewBox="0 0 44 42" aria-hidden="true">
          <path
            fill="currentColor"
            d="M3 16a16 14 0 1 1 16 14l-6-1-9 5 2-10Q3 21 3 16"
          />
          <path
            fill="var(--logo)"
            stroke="var(--bg)"
            stroke-width="2.4"
            d="M15 25a13.5 12 0 1 1 25 6l1 8-8-3a13 12 0 0 1-18-11Z"
          />
          <path
            d="M24 25q4 5 9 0"
            fill="none"
            stroke="var(--text)"
            stroke-width="2.4"
            stroke-linecap="round"
          />
        </svg>
        <span>{{ $t("brand") }}</span>
      </div>
      <label class="picker language-picker" :title="$t('language')">
        <Languages aria-hidden="true" />
        <span aria-hidden="true">{{
          $i18n.locale === "en" ? "English" : "简体中文"
        }}</span>
        <ChevronDown aria-hidden="true" />
        <select v-model="language" :aria-label="$t('language')">
          <option value="auto">{{ $t("auto") }}</option>
          <option value="zh-CN" lang="zh-CN">简体中文</option>
          <option value="en" lang="en">English</option>
        </select>
      </label>
      <ThemePicker />
      <template v-if="live">
        <div v-if="seconds" class="timer" :class="{ danger: seconds <= 60 }">
          <Clock3 /><span>{{ $t(!epoch ? "inviteLeft" : "chatLeft") }}</span
          >{{ countdown }}
        </div>
        <button
          class="icon mobile"
          :aria-label="$t('details')"
          @click="modal = 'details'"
        >
          <Info />
        </button>
        <button class="danger" @click="modal = 'exit'">
          <LogOut />{{ $t("end") }}
        </button>
      </template>
      <button v-else class="help" @click="modal = 'help'">
        <CircleHelp />{{ $t("help") }}
      </button>
    </header>
    <div class="sr" role="status">{{ $t(title) }} {{ notice }}</div>
    <div v-if="!live" class="welcome">
      <div v-if="phase === 'ended'" class="card">
        <div class="badge"><LockKeyhole /></div>
        <h1>{{ $t(ending) }}</h1>
        <p>{{ $t("noRestore") }}</p>
        <a class="primary" href="/">{{ $t("newChat") }}<ArrowRight /></a>
      </div>
      <Landing v-else :joining="phase === 'join'" @start="start" />
      <footer v-if="phase !== 'ended'">
        {{ $t("disclaimer") }}
      </footer>
    </div>
    <div v-else class="workspace">
      <aside>
        <h3>{{ $t("details") }}</h3>
        <p class="connection">
          <WifiOff v-if="phase === 'offline'" /><ShieldCheck v-else />{{
            $t(title)
          }}
        </p>
        <p><Users /> {{ $t("two") }}</p>
        <p><LockKeyhole />{{ $t("encrypted") }}</p>
        <p><Clock3 />{{ $t(epoch ? "chatDuration" : "inviteDuration") }}</p>
        <SafetyCode v-if="active && safetyCode" :code="safetyCode" />
        <hr />
        <small
          >{{ $t(epoch ? "usedInvite" : "singleUse") }}
          {{ $t("refreshHint") }}</small
        >
        <small v-if="active"
          >{{ $t("dropHint") }} {{ $t("limits", limits) }}</small
        >
        <label v-if="supported" class="wake"
          ><Sun />{{ $t("wake") }}<input v-model="enabled" type="checkbox"
        /></label>
      </aside>
      <div class="panel">
        <Conversation
          v-if="seenChat"
          v-show="canText"
          ref="conversation"
          @details="modal = 'details'"
          :room="room"
        />
        <div v-if="!canText" class="stage">
          <div v-if="!reveal || queuePaused" class="card">
            <div class="badge"><WifiOff /></div>
            <h2>
              {{ $t(phase === "offline" && grace ? "peerOffline" : title) }}
            </h2>
            <p v-if="queuePaused">{{ $t("queuePaused") }}</p>
            <p v-else-if="grace">{{ $t("grace", { seconds: grace }) }}</p>
            <button class="danger" @click="modal = 'exit'">
              {{ $t("destroy") }}
            </button>
          </div>
          <div v-else-if="phase === 'waiting'" class="card">
            <div class="badge"><Users /></div>
            <h2>{{ $t("waiting") }}</h2>
            <p>{{ $t("privateLink") }}</p>
            <label for="invitation">{{ $t("singleLink") }}</label>
            <div class="link">
              <input
                id="invitation"
                ref="field"
                readonly
                :aria-label="$t('link')"
                :value="shown ? link : '••••••••••••••••••••'"
                @focus="field?.select()"
              />
              <button
                class="icon"
                :aria-label="$t(shown ? 'hide' : 'show')"
                @click="shown = !shown"
              >
                <EyeOff v-if="shown" /><Eye v-else />
              </button>
            </div>
            <div class="actions">
              <button class="primary" :disabled="!link" @click="copyLink">
                <Copy />{{ $t("copy") }}
              </button>
              <button :disabled="!link" @click="showQr">
                <QrCode />{{ $t("qr") }}
              </button>
            </div>
            <button v-if="canShare" class="wide" @click="share">
              <Share2 />{{ $t("share") }}
            </button>
            <small>{{ $t("pauseHint") }}</small>
          </div>
          <div v-else class="card">
            <div class="badge"><RefreshCw /></div>
            <h2>{{ $t(title) }}</h2>
            <button
              v-if="phase === 'retry'"
              class="primary"
              @click="post({ type: 'JOIN', invite: '', secret: '' })"
            >
              {{ $t("rejoin") }}
            </button>
          </div>
        </div>
      </div>
    </div>
    <div v-if="notice && !masked" class="toast" aria-hidden="true">
      {{ notice }}
    </div>
    <Sheet
      v-if="modal === 'exit'"
      :title="$t('confirmEnd')"
      @close="modal = ''"
    >
      <p>{{ $t("clearHint") }}</p>
      <div class="actions">
        <button @click="modal = ''">{{ $t("cancel") }}</button><button
          class="destructive"
          @click="finish()"
        >
          {{ $t("destroy") }}
        </button>
      </div>
    </Sheet>
    <Sheet
      v-else-if="modal === 'qr' && link && reveal"
      :title="$t('scan')"
      @close="modal = ''"
    >
      <canvas ref="qr" class="qr" :aria-label="$t('inviteQr')" />
      <p>{{ $t("qrHint") }}</p>
    </Sheet>
    <Sheet
      v-else-if="modal === 'details'"
      :title="$t('details')"
      @close="modal = ''"
    >
      <SafetyCode v-if="active && safetyCode" :code="safetyCode" />
      <p>
        {{ $t(title) }}
      </p>
      <label v-if="supported" class="wake"
        ><Sun />{{ $t("wake") }}<input v-model="enabled" type="checkbox"
      /></label>
      <p>{{ $t("refreshHint") }}</p>
      <p>
        {{ $t("limits", limits) }}
      </p>
    </Sheet>
    <Sheet v-else-if="modal === 'help'" :title="$t('help')" @close="modal = ''">
      <h3>{{ $t("stepShare") }}</h3>
      <p>{{ $t("stepShareHint") }}</p>
      <h3>{{ $t("stepJoin") }}</h3>
      <p>
        {{ $t("stepJoinHint") }}
      </p>
      <p>
        {{ $t("receipts") }}
      </p>
      <h3>{{ $t("stepEnd") }}</h3>
      <p>{{ $t("stepEndHint") }}</p>
      <small>{{ $t("privacy") }}</small>
    </Sheet>
  </main>
</template>
