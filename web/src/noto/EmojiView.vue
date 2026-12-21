<script setup lang="ts">
import { computed, ref } from "vue";
import { ChevronLeft, ChevronRight } from "lucide-vue-next";
import { pageSize, pages, parts, tokens } from "./catalog";
import Tile from "./Tile.vue";

const props = defineProps<{ text?: string }>();
defineEmits<{ pick: [token: string] }>();
const page = ref(0);
const start = computed(() => page.value * pageSize);
const message = computed(() => parts(props.text ?? ""));
</script>

<template>
  <template v-if="text !== undefined">
    <template v-for="(part, i) in message" :key="i">
      <template v-if="part.id === undefined">{{ part.text }}</template>
      <Tile v-else :id="part.id" :label="part.text" />
    </template>
  </template>
  <template v-else>
    <div class="emoji-grid">
      <button
        v-for="(token, i) in tokens.slice(start, start + pageSize)"
        :key="token"
        :aria-label="token"
        :title="token"
        @click="$emit('pick', token)"
      >
        <Tile :id="start + i" :label="token" />
      </button>
    </div>
    <div class="emoji-nav">
      <button
        class="icon"
        :aria-label="$t('emojiPrevious')"
        @click="page = (page + pages - 1) % pages"
      >
        <ChevronLeft />
      </button>
      <span aria-live="polite">{{ page + 1 }} / {{ pages }}</span>
      <button
        class="icon"
        :aria-label="$t('emojiNext')"
        @click="page = (page + 1) % pages"
      >
        <ChevronRight />
      </button>
    </div>
  </template>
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
  font-size: 11px;
  overflow-wrap: anywhere;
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
