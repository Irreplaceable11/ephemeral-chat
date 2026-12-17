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

const props = defineProps<{ invite: string; takeSecret: () => string }>();
const room = useRoom(props.invite, props.takeSecret);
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
const states = {
  home: "双人临时聊天",
  join: "一次性邀请",
  ended: "会话结束",
  connecting: "正在连接",
  waiting: "等待对方加入",
  busy: "创建者暂时离线，正在等待",
  retry: "暂时无法加入",
  handshake: "正在建立加密连接",
  active: "加密聊天中",
  offline: "正在重新连接",
};
const title = computed(() =>
  masked.value && phase.value !== "offline"
    ? "正在检查连接"
    : states[phase.value],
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
    if (link.value && reveal.value) warn("邀请链接已复制");
  } catch {
    if (!link.value || !reveal.value) return;
    shown.value = true;
    await nextTick();
    field.value?.select();
    warn("请手动复制选中的链接");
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
      warn("无法分享，请复制链接");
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
    warn("二维码生成失败，请复制链接");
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
        <span>片语</span>
      </div>
      <ThemePicker />
      <template v-if="live">
        <div v-if="seconds" class="timer" :class="{ danger: seconds <= 60 }">
          <Clock3 /><span>{{ !epoch ? "邀请剩余" : "会话剩余" }}</span
          >{{ countdown }}
        </div>
        <button
          class="icon mobile"
          aria-label="会话详情"
          @click="modal = 'details'"
        >
          <Info />
        </button>
        <button class="danger" @click="modal = 'exit'"><LogOut />结束</button>
      </template>
      <button v-else class="help" @click="modal = 'help'">
        <CircleHelp />使用说明
      </button>
    </header>
    <div class="sr" role="status">{{ title }} {{ notice }}</div>
    <div v-if="!live" class="welcome">
      <div v-if="phase === 'ended'" class="card">
        <div class="badge"><LockKeyhole /></div>
        <h1>{{ ending }}</h1>
        <p>此页面无法恢复之前的会话。</p>
        <a class="primary" href="/">新建临时聊天<ArrowRight /></a>
      </div>
      <Landing v-else :joining="phase === 'join'" @start="start" />
      <footer v-if="phase !== 'ended'">
        禁止用于违法用途。文件未经安全扫描，对方可保存消息和文件。
      </footer>
    </div>
    <div v-else class="workspace">
      <aside>
        <h3>会话详情</h3>
        <p class="connection">
          <WifiOff v-if="phase === 'offline'" /><ShieldCheck v-else />{{
            title
          }}
        </p>
        <p><Users /> 仅限两人</p>
        <p><LockKeyhole />端到端加密</p>
        <p><Clock3 />{{ epoch ? "会话" : "邀请" }}有效期 30 分钟</p>
        <SafetyCode v-if="active && safetyCode" :code="safetyCode" />
        <hr />
        <small
          >{{
            epoch ? "邀请已失效。" : "邀请仅可使用一次。"
          }}刷新或关闭网页将丢失会话。</small
        >
        <small v-if="active"
          >可拖放文件或粘贴图片。压缩后图片上限
          {{ limits.imageMiB }} MiB，文件上限 {{ limits.fileMiB }} MiB。</small
        >
        <label v-if="supported" class="wake"
          ><Sun />保持屏幕常亮<input v-model="enabled" type="checkbox"
        /></label>
      </aside>
      <div class="panel">
        <Conversation
          v-if="seenChat"
          v-show="active"
          ref="conversation"
          @details="modal = 'details'"
          :room="room"
        />
        <div v-if="!active" class="stage">
          <div v-if="!reveal" class="card">
            <div class="badge"><WifiOff /></div>
            <h2>
              {{
                phase === "offline" && grace
                  ? "对方暂时离线，等待重新连接"
                  : title
              }}
            </h2>
            <p v-if="grace">剩余宽限 {{ grace }} 秒</p>
            <button class="danger" @click="modal = 'exit'">结束并销毁</button>
          </div>
          <div v-else-if="phase === 'waiting'" class="card">
            <div class="badge"><Users /></div>
            <h2>等待对方加入</h2>
            <p>拿到链接的人都可以加入，请只私发给对方。</p>
            <label for="invitation">一次性邀请链接</label>
            <div class="link">
              <input
                id="invitation"
                ref="field"
                readonly
                aria-label="邀请链接"
                :value="shown ? link : '••••••••••••••••••••'"
                @focus="field?.select()"
              />
              <button
                class="icon"
                :aria-label="shown ? '隐藏链接' : '显示链接'"
                @click="shown = !shown"
              >
                <EyeOff v-if="shown" /><Eye v-else />
              </button>
            </div>
            <div class="actions">
              <button class="primary" :disabled="!link" @click="copyLink">
                <Copy />复制链接
              </button>
              <button :disabled="!link" @click="showQr">
                <QrCode />二维码
              </button>
            </div>
            <button v-if="canShare" class="wide" @click="share">
              <Share2 />系统分享
            </button>
            <small>切到其他应用发送链接时本页可能暂停，请尽快回来。</small>
          </div>
          <div v-else class="card">
            <div class="badge"><RefreshCw /></div>
            <h2>{{ title }}</h2>
            <button
              v-if="phase === 'retry'"
              class="primary"
              @click="post({ type: 'JOIN', invite: '', secret: '' })"
            >
              重新加入
            </button>
          </div>
        </div>
      </div>
    </div>
    <div v-if="notice && !masked" class="toast" aria-hidden="true">
      {{ notice }}
    </div>
    <Sheet v-if="modal === 'exit'" title="结束并销毁？" @close="modal = ''">
      <p>本机消息和附件将立即清除，无法恢复。对方保存的副本不会被删除。</p>
      <div class="actions">
        <button @click="modal = ''">取消</button
        ><button class="destructive" @click="finish()">结束并销毁</button>
      </div>
    </Sheet>
    <Sheet
      v-else-if="modal === 'qr' && link && reveal"
      title="面对面扫码加入"
      @close="modal = ''"
    >
      <canvas ref="qr" class="qr" aria-label="邀请二维码" />
      <p>只让受邀人扫码，二维码包含完整邀请链接。</p>
    </Sheet>
    <Sheet v-else-if="modal === 'details'" title="会话详情" @close="modal = ''">
      <SafetyCode v-if="active && safetyCode" :code="safetyCode" />
      <p>
        {{ title }}
      </p>
      <label v-if="supported" class="wake"
        ><Sun />保持屏幕常亮<input v-model="enabled" type="checkbox"
      /></label>
      <p>关闭或刷新本页将丢失会话。</p>
      <p>
        压缩后图片上限 {{ limits.imageMiB }} MiB，文件上限
        {{ limits.fileMiB }} MiB。
      </p>
    </Sheet>
    <Sheet v-else-if="modal === 'help'" title="使用说明" @close="modal = ''">
      <h3>01　分享邀请</h3>
      <p>创建后 30 分钟内，请将链接私下发给一位朋友。链接只能使用一次。</p>
      <h3>02　加入聊天</h3>
      <p>
        对方点击「加入聊天」后，双方自动建立加密连接。网页无法确认持有链接的人是谁，请勿转发。
      </p>
      <p>
        「已发送」表示消息已交给浏览器发送。「已送达」表示对方设备已接收并验证消息，不代表已读。断线前未收到回执时会显示「状态未知」。
      </p>
      <h3>03　到时结束</h3>
      <p>对方加入后重新计时 30 分钟。任何一方都能提前结束。刷新后无法恢复。</p>
      <small
        >服务端可见连接信息。无法阻止对方截图、复制或保存文件。文件未经安全扫描，请谨慎下载。</small
      >
    </Sheet>
  </main>
</template>
