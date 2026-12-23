<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import {
  ArrowDown,
  CheckCheck,
  Download,
  FileText,
  Image,
  MessagesSquare,
  Paperclip,
  Send,
  ShieldCheck,
  Smile,
  Trash2,
  X,
  Zap,
} from "lucide-vue-next";
import { bytes, type Entry, type useRoom } from "../session/useRoom";
import { decode, encodeImage, MiB } from "../session/images";
import type { Kind } from "../shared";
import Sheet from "./Sheet.vue";
import EmojiPicker from "./EmojiPicker.vue";
import "./conversation.css";

const emit = defineEmits<{ details: [] }>();
const props = defineProps<{ room: ReturnType<typeof useRoom> }>();
const {
  peer,
  route,
  directId,
  directWait,
  held,
  rtt,
  dual,
  config,
  active,
  canText,
  sendText,
  grace,
  valid,
  post,
  warn,
  epoch,
  entries,
  trimmed,
  transfer,
  used,
  limits,
  seconds,
  recheck,
  phase,
} = props.room;
const promptDirect = ref(false);
function closePrompt() {
  promptDirect.value = false;
  if (route.value === "incoming") peer.close();
}
watch(route, () => {
  promptDirect.value = false;
  clear();
});
watch(active, (ok) => {
  if (!ok) promptDirect.value = false;
});
watch(canText, (ok) => {
  if (!ok) {
    pickingEmoji.value = false;
    composing = false;
  }
});
const stream = ref<HTMLElement>();
const editor = ref<HTMLTextAreaElement>();
const draft = ref("");
const pickingEmoji = ref(false);
function insertEmoji(token: string) {
  const input = editor.value;
  if (!input || !canText.value) return;
  input.setRangeText(token, input.selectionStart, input.selectionEnd, "end");
  draft.value = input.value;
  pickingEmoji.value = false;
  void nextTick(() => {
    input.focus();
    resize();
  });
}
const unseen = ref(0);
let anchor: { id: string; offset: number } | undefined;
let observer: ResizeObserver | undefined;
let composing = false;
let compositionEnd = -Infinity;
function remember() {
  const list = stream.value;
  if (!list || !canText.value || !list.clientHeight) return;
  if (list.scrollHeight - list.scrollTop - list.clientHeight <= 64) {
    anchor = undefined;
    unseen.value = 0;
  } else {
    const first = Array.from(
      list.querySelectorAll<HTMLElement>("article"),
    ).find((el) => el.offsetTop + el.offsetHeight > list.scrollTop);
    if (first)
      anchor = { id: first.id, offset: first.offsetTop - list.scrollTop };
  }
}
function restore() {
  const list = stream.value;
  if (!list || !canText.value) return;
  const first = anchor && document.getElementById(anchor.id);
  if (first && anchor) list.scrollTop = first.offsetTop - anchor.offset;
  else list.scrollTop = list.scrollHeight;
}
defineExpose({ restore });
watch(
  () => [entries.value.length, entries.value.at(-1)?.id],
  () => {
    if (anchor) unseen.value++;
    void nextTick(restore);
  },
);
function resize() {
  const input = editor.value;
  if (!input) return;
  input.style.height = "auto";
  input.style.height = input.scrollHeight + "px";
  restore();
}
function send() {
  if (!canText.value || composing || !draft.value.trim()) return;
  if (!sendText(draft.value)) return;
  draft.value = "";
  void nextTick(resize);
}
function keydown(event: KeyboardEvent) {
  if (
    event.key !== "Enter" ||
    event.shiftKey ||
    event.isComposing ||
    composing ||
    event.keyCode === 229 ||
    performance.now() - compositionEnd < 50
  )
    return;
  if (matchMedia("(min-width:600px) and (pointer:fine)").matches) {
    event.preventDefault();
    if (!event.repeat) send();
  }
}
function endComposition() {
  composing = false;
  compositionEnd = performance.now();
}

const imageInput = ref<HTMLInputElement>();
const fileInput = ref<HTMLInputElement>();
const selected = ref<{ file: File; kind: Kind }>();
const preparing = ref(false);
const preview = ref(false);
const canvas = ref<HTMLCanvasElement>();
const full = computed(
  () =>
    used.value + (transfer.value?.offer.size ?? 0) >
    (transfer.value?.direct ? 100 : 50) * MiB,
);
const downloads = new Map<Entry, { url: string; timer: number }>();
let selection = 0;
let pickerEpoch = epoch.value;
let pending: { file: File; kind: Kind } | undefined;
function clear() {
  selection++;
  preparing.value = preview.value = false;
  selected.value = undefined;
  if (canvas.value) canvas.value.width = canvas.value.height = 0;
}
function revokeDownload(entry: Entry) {
  const item = downloads.get(entry);
  if (!item) return;
  URL.revokeObjectURL(item.url);
  clearTimeout(item.timer);
  downloads.delete(entry);
}
function clearDownloads() {
  for (const entry of downloads.keys()) revokeDownload(entry);
}
function releaseAttachment(entry: Entry) {
  revokeDownload(entry);
  entry.blob = undefined;
  entry.status = "released";
}
function pick(kind: Kind) {
  if (!valid() || transfer.value) return;
  pickerEpoch = epoch.value;
  const input = kind === "image" ? imageInput.value : fileInput.value;
  input?.click();
}
function choose(event: Event, kind: Kind) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  if (phase.value !== "active" || epoch.value !== pickerEpoch)
    return warn("changed");
  pending = { file, kind };
  recheck();
}
watch([phase, epoch], () => {
  if (pending && (phase.value !== "active" || epoch.value !== pickerEpoch)) {
    pending = undefined;
    warn("changed");
  }
});
watch(
  active,
  (ok) => {
    if (!ok) {
      pickingEmoji.value = false;
      clear();
      clearDownloads();
      composing = false;
      return;
    }
    void nextTick(resize);
    if (pending && epoch.value === pickerEpoch) {
      const { file, kind } = pending;
      pending = undefined;
      void prepare(file, kind);
    }
  },
  { flush: "sync" },
);
function size(n: number) {
  return n < 1024
    ? n + " B"
    : n < MiB
      ? (n / 1024).toFixed(1) + " KiB"
      : (n / MiB).toFixed(2) + " MiB";
}
async function paint(blob: Blob, current: () => boolean) {
  await nextTick();
  if (!current()) return;
  const { bitmap } = await decode(blob, current);
  try {
    const el = canvas.value;
    if (!el || !current()) return;
    const scale = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height));
    el.width = Math.max(1, Math.round(bitmap.width * scale));
    el.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = el.getContext("2d");
    if (!ctx) throw Error("noPreview");
    ctx.drawImage(bitmap, 0, 0, el.width, el.height);
  } finally {
    bitmap.close();
  }
}
async function prepare(file: File, kind: Kind) {
  if (!valid() || selected.value || preparing.value || preview.value) return;
  if (transfer.value) return warn("wait");
  if (limits.value.paused) return warn("sendBusy");
  const max = kind === "image" ? 25 : limits.value.fileMiB;
  if (!file.size || file.size > max * MiB) return warn("size", { max });
  if (
    bytes(file.name) > 180 ||
    /[\\/\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(
      file.name,
    )
  )
    return warn("rename");
  const token = ++selection;
  const current = () => token === selection && valid();
  preparing.value = true;
  try {
    if (kind === "file") selected.value = { file, kind };
    else {
      const result = await encodeImage(file, current, limits.value);
      if (!current()) return;
      selected.value = { ...result, kind };
      await paint(result.file, current);
    }
  } catch (e) {
    if (!current()) return;
    clear();
    const key = e instanceof Error ? e.message : "";
    if (key === "size" || key === "largeImage")
      warn(key, { max: key === "size" ? 25 : limits.value.imageMiB });
    else if (
      key === "dimensions" ||
      key === "unsupportedImage" ||
      key === "noPreview"
    )
      warn(key);
    else warn("imageFailed");
  } finally {
    if (current()) preparing.value = false;
  }
}
function offer() {
  if (!valid() || !selected.value || preparing.value || transfer.value) return;
  const { file, kind } = selected.value;
  if (route.value !== "relay" && route.value !== "direct")
    return warn("changed");
  post({ type: "OFFER_FILE", file, kind, direct: directId.value || undefined });
  clear();
}
function decide(accept: boolean) {
  const t = transfer.value;
  if (!t || !valid() || (accept && full.value)) return;
  t.pending = false;
  post({ type: "DECIDE_FILE", id: t.offer.id, accept });
}
async function showImage(blob: Blob) {
  if (!valid()) return;
  const token = ++selection;
  preview.value = true;
  try {
    await paint(blob, () => token === selection && valid());
  } catch {
    if (token === selection) {
      clear();
      warn("unsafePreview");
    }
  }
}
function download(entry: Entry) {
  if (!valid() || !entry.blob || !entry.offer) return;
  const a = document.createElement("a");
  const previous = downloads.get(entry);
  if (previous) clearTimeout(previous.timer);
  const url =
    previous?.url ??
    URL.createObjectURL(
      entry.blob.slice(0, entry.blob.size, "application/octet-stream"),
    );
  a.href = url;
  a.download = entry.offer.name;
  a.click();
  downloads.set(entry, {
    url,
    timer: window.setTimeout(() => revokeDownload(entry), 30000),
  });
}
function paste(event: ClipboardEvent) {
  const file = event.clipboardData?.files[0];
  if (file) {
    event.preventDefault();
    void prepare(file, "image");
  }
}
function drop(event: DragEvent) {
  const file = event.dataTransfer?.files[0];
  if (file)
    void prepare(file, file.type.startsWith("image/") ? "image" : "file");
}
onMounted(() => {
  if (stream.value) {
    observer = new ResizeObserver(restore);
    observer.observe(stream.value);
  }
  restore();
});
onUnmounted(() => {
  observer?.disconnect();
  clear();
  clearDownloads();
  pending = undefined;
  draft.value = "";
});
</script>

<template>
  <section
    class="conversation"
    @drop.prevent="drop"
    @dragover.prevent
    @paste="paste"
  >
    <div v-if="!active" class="chat-heading" role="status">
      <small
        >{{ $t(phase === "offline" && grace ? "peerOffline" : "offline") }}
        <template v-if="phase === 'offline' && grace">
          · {{ $t("grace", { seconds: grace }) }}</template
        >
        <br />{{ $t("queueHint") }}
      </small>
    </div>
    <div v-else class="chat-heading">
      <strong v-if="!config"><MessagesSquare />{{ $t("chat") }}</strong>
      <button
        v-else
        class="direct-toggle"
        :disabled="route === 'relay' && !!transfer"
        :title="$t(route === 'relay' ? 'directTitle' : 'stopDirect')"
        @click="route === 'relay' ? (promptDirect = true) : peer.close()"
      >
        <Zap />{{
          $t(
            dual
              ? "directDual"
              : route === "connecting"
                ? "directConnecting"
                : route,
          )
        }}
        <span v-if="route === 'direct' && rtt !== undefined">{{ rtt }} ms</span>
        <X v-if="route !== 'relay'" />
      </button>
      <button :title="$t('viewDetails')" @click="emit('details')">
        <ShieldCheck />{{ $t("connected") }}
      </button>
    </div>
    <div
      ref="stream"
      class="stream"
      role="log"
      :aria-label="$t('history')"
      tabindex="0"
      @scroll="remember"
    >
      <p class="divider">
        {{ $t(trimmed ? "trimmed" : "joined") }}
      </p>
      <article
        v-for="entry in entries"
        :id="'msg-' + entry.id"
        :key="entry.id"
        :class="{ mine: entry.mine }"
      >
        <p v-if="entry.divider" class="divider">{{ $t(entry.divider) }}</p>
        <template v-else>
          <div v-if="entry.offer" class="bubble attachment">
            <b
              ><FileText /><bdi>{{ entry.offer.name }}</bdi></b
            >
            <div>{{ size(entry.offer.size) }}</div>
            <div v-if="entry.blob && active" class="actions">
              <button
                v-if="entry.offer.kind === 'image'"
                @click="showImage(entry.blob)"
              >
                {{ $t("preview") }}
              </button>
              <button @click="download(entry)">
                <Download />{{ $t("download") }}
              </button>
              <button
                class="icon"
                :aria-label="$t('release')"
                :title="$t('release')"
                @click="releaseAttachment(entry)"
              >
                <Trash2 />
              </button>
            </div>
          </div>
          <div v-else class="bubble" dir="auto">{{ entry.text }}</div>
          <small v-if="entry.status">
            <CheckCheck v-if="entry.status === 'delivered'" />{{
              entry.status && $t(entry.status)
            }}
          </small>
        </template>
      </article>
    </div>
    <div class="composer">
      <button
        v-if="unseen"
        class="new"
        @click="
          anchor = undefined;
          unseen = 0;
          restore();
        "
      >
        <ArrowDown />{{ $t("unseen", unseen) }}
      </button>
      <div v-if="transfer" class="transfer">
        <div>
          <bdi>{{ transfer.offer.name }}</bdi> ·
          {{ size(transfer.offer.size) }} ·
          {{ $t(transfer.direct ? "direct" : "viaRelay") }}
          <small v-if="transfer.speed">
            · {{ size(transfer.speed) }}/s · ≈
            {{
              Math.ceil(
                (transfer.offer.size - transfer.progress) / transfer.speed,
              )
            }}
            s</small
          >
        </div>
        <small v-if="transfer.running" class="transfer-wake">{{
          $t(held ? "transferAwake" : "transferVisible")
        }}</small>
        <template v-if="transfer.pending">
          <small>{{ $t("scanHint") }} {{ full ? $t("full") : "" }}</small>
          <div class="actions">
            <button @click="decide(false)">{{ $t("decline") }}</button><button
              class="primary"
              :disabled="full"
              @click="decide(true)"
            >
              {{ $t("accept") }}
            </button>
          </div>
        </template>
        <div v-else class="transfer-progress">
          <span>{{
            $t(
              transfer.mine && !transfer.running
                ? "awaitAccept"
                : "transferring",
            )
          }}</span>
          <progress
            :aria-label="$t('progress')"
            :value="transfer.progress"
            :max="transfer.offer.size"
          />
          <button
            class="icon"
            :aria-label="$t('cancelTransfer')"
            @click="post({ type: 'CANCEL_FILE', id: transfer.offer.id })"
          >
            <X />
          </button>
        </div>
      </div>
      <div class="compose-row">
        <label for="message">
          {{ $t("message") }}<span>{{ $t("keys") }}</span>
        </label>
        <textarea
          id="message"
          ref="editor"
          v-model="draft"
          rows="1"
          :placeholder="$t('placeholder')"
          :aria-label="$t('input')"
          autocomplete="off"
          spellcheck="false"
          @input="resize"
          @keydown="keydown"
          @compositionstart="composing = true"
          @compositionend="endComposition"
        />
        <input
          ref="imageInput"
          hidden
          type="file"
          accept="image/*"
          @change="choose($event, 'image')"
        />
        <input
          ref="fileInput"
          hidden
          type="file"
          @change="choose($event, 'file')"
        />
        <button
          class="icon"
          :title="$t('emoji')"
          :aria-label="$t('emoji')"
          aria-haspopup="dialog"
          @click="pickingEmoji = true"
        >
          <Smile />
        </button>
        <button
          class="icon"
          :disabled="
            !active || !!transfer || (route !== 'relay' && route !== 'direct')
          "
          :title="$t('chooseImage')"
          :aria-label="$t('chooseImage')"
          @click="pick('image')"
        >
          <Image />
        </button>
        <button
          class="icon"
          :disabled="
            !active || !!transfer || (route !== 'relay' && route !== 'direct')
          "
          :title="$t('chooseFile')"
          :aria-label="$t('chooseFile')"
          @click="pick('file')"
        >
          <Paperclip />
        </button>
        <button
          class="primary"
          :aria-label="$t('send')"
          :title="$t('send')"
          :disabled="!draft.trim()"
          @click="send"
        >
          <Send /><span>{{ $t("send") }}</span>
        </button>
      </div>
    </div>
    <Sheet
      v-if="pickingEmoji && canText"
      :title="$t('emoji')"
      @close="pickingEmoji = false"
    >
      <EmojiPicker @pick="insertEmoji" />
    </Sheet>
    <Sheet
      v-if="preparing || selected || preview"
      :title="
        $t(preview ? 'imagePreview' : preparing ? 'processing' : 'confirmSend')
      "
      @close="clear"
    >
      <canvas
        v-if="preview || selected?.kind === 'image'"
        ref="canvas"
        class="preview"
      />
      <template v-if="selected">
        <bdi>{{ selected.file.name }}</bdi> · {{ size(selected.file.size) }} ·
        {{ $t(directId ? "direct" : "viaRelay") }}
        <p>
          {{ $t(selected.kind === "image" ? "compressed" : "metadata") }}
        </p>
        <p
          v-if="
            !directId &&
            seconds < 30 + selected.file.size / (limits.bulkKbps * 125)
          "
          class="danger"
        >
          {{ $t("shortTime") }}
        </p>
        <button
          class="primary wide"
          :disabled="preparing || !!transfer"
          @click="offer"
        >
          {{ $t(selected.kind === "file" ? "sendFile" : "sendImage") }}
        </button>
      </template>
    </Sheet>
    <Sheet
      v-if="active && (promptDirect || route === 'incoming')"
      :title="$t(route === 'incoming' ? 'incoming' : 'directTitle')"
      @close="closePrompt"
    >
      <p>{{ $t("directHint") }}</p>
      <p v-if="route !== 'incoming' && directWait">
        {{ $t("directWait", { seconds: directWait }) }}
      </p>
      <p v-if="config?.stun.length" class="stun-notice">
        {{ $t("stunDisclosure") }}
        <bdi>{{ config.stun.map((url) => url.slice(5)).join(" · ") }}</bdi>
      </p>
      <div class="actions">
        <button @click="closePrompt">{{ $t("keepRelay") }}</button>
        <button
          class="primary"
          :disabled="route !== 'incoming' && directWait > 0"
          @click="route === 'incoming' ? peer.accept() : peer.request()"
        >
          {{ $t(route === "incoming" ? "allowDirect" : "askDirect") }}
        </button>
      </div>
    </Sheet>
  </section>
</template>
