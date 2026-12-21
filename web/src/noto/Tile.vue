<script lang="ts">
const sprites = import.meta.glob<string>("./noto-*.webp", {
  eager: true,
  import: "default",
  query: "?url",
});
</script>

<script setup lang="ts">
import { ref } from "vue";
import { pageSize } from "./catalog";
defineProps<{ id: number; label: string }>();
const failed = ref(false);
</script>

<template>
  <template v-if="failed">{{ label }}</template>
  <span v-else class="emoji-tile" role="img" :aria-label="label" :title="label">
    <span aria-hidden="true">{{ label }}</span>
    <img
      alt=""
      draggable="false"
      :src="sprites['./noto-' + Math.floor(id / pageSize) + '.webp']"
      :style="{
        left: -(id % 6) * 100 + '%',
        top: -Math.floor((id % pageSize) / 6) * 100 + '%',
      }"
      @error="failed = true"
    />
  </span>
</template>

<style>
.emoji-tile {
  display: inline-block;
  position: relative;
  overflow: hidden;
  width: 1.8em;
  height: 1.8em;
  vertical-align: middle;
}
.emoji-grid .emoji-tile {
  width: min(11vw, 40px);
  height: min(11vw, 40px);
}
/* Keep the original Unicode in copied messages. */
.emoji-tile > span {
  opacity: 0;
}
.emoji-tile img {
  pointer-events: none;
  position: absolute;
  max-width: none;
  width: 600%;
  height: 500%;
}
</style>
