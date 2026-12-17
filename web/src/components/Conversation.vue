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
  Trash2,
  X,
} from "lucide-vue-next";
import { bytes, type Entry, type useRoom } from "../session/useRoom";
import { textRecord } from "../worker/wire";
import { decode, encodeImage, MiB } from "../session/images";
import type { Kind } from "../shared";
import Sheet from "./Sheet.vue";
import "./conversation.css";

const emit = defineEmits<{ details: [] }>();
const props = defineProps<{ room: ReturnType<typeof useRoom> }>();
const {
  active,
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
const stream = ref<HTMLElement>();
const editor = ref<HTMLTextAreaElement>();
const draft = ref("");
const unseen = ref(0);
let anchor: { id: string; offset: number } | undefined;
let observer: ResizeObserver | undefined;
let composing = false;
let compositionEnd = -Infinity;
function remember() {
  const list = stream.value;
  if (!list || !active.value || !list.clientHeight) return;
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
  if (!list || !active.value) return;
  const first = anchor && document.getElementById(anchor.id);
  if (first && anchor) list.scrollTop = first.offsetTop - anchor.offset;
  else list.scrollTop = list.scrollHeight;
}
defineExpose({ restore });
watch(
  () => entries.value.at(-1)?.id,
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
  if (!valid() || composing || !draft.value.trim()) return;
  if (!textRecord(draft.value)) return warn("消息过长，请分条发送");
  post({ type: "SEND_TEXT", text: draft.value });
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
  () => used.value + (transfer.value?.offer.size ?? 0) > 50 * MiB,
);
const downloads = new Map<string, number>();
let selection = 0;
let pickerEpoch = epoch.value;
let pending: { file: File; kind: Kind } | undefined;
function clear() {
  selection++;
  preparing.value = preview.value = false;
  selected.value = undefined;
  if (canvas.value) canvas.value.width = canvas.value.height = 0;
}
function clearDownloads() {
  for (const [url, timer] of downloads) {
    URL.revokeObjectURL(url);
    clearTimeout(timer);
  }
  downloads.clear();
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
    return warn("连接已变化，请重新选择");
  pending = { file, kind };
  recheck();
}
watch([phase, epoch], () => {
  if (pending && (phase.value !== "active" || epoch.value !== pickerEpoch)) {
    pending = undefined;
    warn("连接已变化，请重新选择");
  }
});
watch(
  active,
  (ok) => {
    if (!ok) {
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
    if (!ctx) throw Error("无法预览");
    ctx.drawImage(bitmap, 0, 0, el.width, el.height);
  } finally {
    bitmap.close();
  }
}
async function prepare(file: File, kind: Kind) {
  if (!valid() || selected.value || preparing.value || preview.value) return;
  if (transfer.value) return warn("请等待当前附件传输结束");
  if (limits.value.paused) return warn("服务器繁忙，暂时无法发送新附件");
  const max = kind === "image" ? 25 : limits.value.fileMiB;
  if (!file.size || file.size > max * MiB)
    return warn(`请选择不超过 ${max} MiB 的非空文件`);
  if (
    bytes(file.name) > 180 ||
    /[\\/\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(
      file.name,
    )
  )
    return warn("文件名过长或包含特殊字符，请重命名");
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
    warn(
      e instanceof Error && !(e instanceof DOMException)
        ? e.message
        : "无法处理图片，可改用普通文件发送",
    );
  } finally {
    if (current()) preparing.value = false;
  }
}
function offer() {
  if (!valid() || !selected.value || preparing.value || transfer.value) return;
  const { file, kind } = selected.value;
  post({ type: "OFFER_FILE", file, kind });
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
      warn("无法安全预览，请手动下载");
    }
  }
}
function download(entry: Entry) {
  if (!valid() || !entry.blob || !entry.offer) return;
  const a = document.createElement("a");
  const url = URL.createObjectURL(
    entry.blob.slice(0, entry.blob.size, "application/octet-stream"),
  );
  a.href = url;
  a.download = entry.offer.name;
  a.click();
  downloads.set(
    url,
    window.setTimeout(() => {
      URL.revokeObjectURL(url);
      downloads.delete(url);
    }, 30000),
  );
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
    <div class="chat-heading">
      <strong><MessagesSquare />双人聊天</strong>
      <button title="查看会话详情" @click="emit('details')">
        <ShieldCheck />已连接
      </button>
    </div>
    <div
      ref="stream"
      class="stream"
      role="log"
      aria-label="聊天记录"
      tabindex="0"
      @scroll="remember"
    >
      <p class="divider">
        {{ trimmed ? "较早记录已清除" : "对方已加入，消息已端到端加密" }}
      </p>
      <article
        v-for="entry in entries"
        :id="'msg-' + entry.id"
        :key="entry.id"
        :class="{ mine: entry.mine }"
      >
        <p v-if="entry.divider" class="divider">{{ entry.divider }}</p>
        <template v-else>
          <div v-if="entry.offer" class="bubble attachment">
            <b
              ><FileText /><bdi>{{ entry.offer.name }}</bdi></b
            >
            <div>{{ size(entry.offer.size) }}</div>
            <div v-if="entry.blob" class="actions">
              <button
                v-if="entry.offer.kind === 'image'"
                @click="showImage(entry.blob)"
              >
                预览
              </button>
              <button @click="download(entry)"><Download />下载</button>
              <button
                class="icon"
                aria-label="释放附件"
                title="释放附件"
                @click="
                  entry.blob = undefined;
                  entry.status = '已释放';
                "
              >
                <Trash2 />
              </button>
            </div>
          </div>
          <div v-else class="bubble" dir="auto">{{ entry.text }}</div>
          <small v-if="entry.status">
            <CheckCheck v-if="entry.status === '已送达'" />{{ entry.status }}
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
        <ArrowDown />{{ unseen }} 条新消息
      </button>
      <div v-if="transfer" class="transfer">
        <div>
          <bdi>{{ transfer.offer.name }}</bdi> · {{ size(transfer.offer.size) }}
        </div>
        <template v-if="transfer.pending">
          <small
            >文件未经安全扫描，请确认来源。{{
              full ? "空间不足，请先释放旧附件。" : ""
            }}</small
          >
          <div class="actions">
            <button @click="decide(false)">拒绝</button
            ><button class="primary" :disabled="full" @click="decide(true)">
              接收
            </button>
          </div>
        </template>
        <div v-else class="transfer-progress">
          <span>{{
            transfer.mine && !transfer.progress ? "等待对方接收" : "传输中"
          }}</span>
          <progress
            aria-label="附件传输进度"
            :value="transfer.progress"
            :max="transfer.offer.size"
          />
          <button
            class="icon"
            aria-label="取消传输"
            @click="post({ type: 'CANCEL_FILE', id: transfer.offer.id })"
          >
            <X />
          </button>
        </div>
      </div>
      <div class="compose-row">
        <label for="message">
          消息<span>Enter 发送 · Shift + Enter 换行</span>
        </label>
        <textarea
          id="message"
          ref="editor"
          v-model="draft"
          rows="1"
          placeholder="输入消息…"
          aria-label="输入消息"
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
          :disabled="!!transfer"
          title="选择图片"
          aria-label="选择图片"
          @click="pick('image')"
        >
          <Image />
        </button>
        <button
          class="icon"
          :disabled="!!transfer"
          title="选择文件"
          aria-label="选择文件"
          @click="pick('file')"
        >
          <Paperclip />
        </button>
        <button
          class="primary"
          aria-label="发送"
          title="发送"
          :disabled="!draft.trim()"
          @click="send"
        >
          <Send /><span>发送</span>
        </button>
      </div>
    </div>
    <Sheet
      v-if="preparing || selected || preview"
      :title="preview ? '图片预览' : preparing ? '正在处理图片' : '确认发送'"
      @close="clear"
    >
      <canvas
        v-if="preview || selected?.kind === 'image'"
        ref="canvas"
        class="preview"
      />
      <template v-if="selected">
        <bdi>{{ selected.file.name }}</bdi> · {{ size(selected.file.size) }}
        <p>
          {{
            selected.kind === "image"
              ? "已自动压缩并移除位置信息。如需原图，请改用文件发送。"
              : "原文件可能包含位置、作者等元数据。对方可以保存文件。"
          }}
        </p>
        <p
          v-if="seconds < 30 + selected.file.size / (limits.bulkKbps * 125)"
          class="danger"
        >
          剩余时间较短，传输可能无法完成。
        </p>
        <button
          class="primary wide"
          :disabled="preparing || !!transfer"
          @click="offer"
        >
          {{ selected.kind === "file" ? "发送文件" : "发送图片" }}
        </button>
      </template>
    </Sheet>
  </section>
</template>
