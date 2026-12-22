<script setup lang="ts">
import { onMounted, ref, shallowRef } from "vue";
import { ChevronLeft, ChevronRight } from "lucide-vue-next";

defineEmits<{ pick: [token: string] }>();
const page = ref(0);
const groups = shallowRef<string[][]>();
const failed = ref(false);
async function load() {
  failed.value = false;
  try {
    groups.value = (await import("./emoji.json")).default;
  } catch {
    failed.value = true;
  }
}
onMounted(load);
</script>

<template>
  <template v-if="groups">
    <div class="emoji-grid">
      <button
        v-for="token in groups[page]"
        :key="token"
        :aria-label="token"
        :title="token"
        @click="$emit('pick', token)"
      >
        {{ token }}
      </button>
    </div>
    <div class="emoji-nav">
      <button
        class="icon"
        :aria-label="$t('emojiPrevious')"
        @click="page = (page + groups.length - 1) % groups.length"
      >
        <ChevronLeft />
      </button>
      <span aria-live="polite">{{ page + 1 }} / {{ groups.length }}</span>
      <button
        class="icon"
        :aria-label="$t('emojiNext')"
        @click="page = (page + 1) % groups.length"
      >
        <ChevronRight />
      </button>
    </div>
  </template>
  <button v-else-if="failed" @click="load">{{ $t("emojiRetry") }}</button>
  <progress v-else :aria-label="$t('emoji')" />
</template>

<style>
.emoji-grid {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
}
.emoji-grid button {
  min-height: 44px;
  height: min(13vw, 60px);
  padding: 0;
  font-family:
    "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif;
  font-size: clamp(24px, 8vw, 32px);
  line-height: 1;
  overflow: hidden;
}
.emoji-nav {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 12px;
  padding-top: 8px;
  border-top: 1px solid var(--line);
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
</style>
