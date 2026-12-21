<script setup lang="ts">
import { onMounted, ref, shallowRef } from "vue";
defineProps<{ text?: string }>();
defineEmits<{ pick: [token: string]; ready: [] }>();

// Keep the catalog, picker and sprite URLs out of the initial bundle.
const view = shallowRef<typeof import("../noto/EmojiView.vue").default>();
const failed = ref(false);
async function load() {
  failed.value = false;
  try {
    view.value = (await import("../noto/EmojiView.vue")).default;
  } catch {
    failed.value = true;
  }
}
onMounted(load);
</script>

<template>
  <component
    v-if="view"
    :is="view"
    :text="text"
    @vue:mounted="$emit('ready')"
    @pick="$emit('pick', $event)"
  />
  <template v-else-if="text">{{ text }}</template>
  <button v-else-if="failed" @click="load">{{ $t("emojiRetry") }}</button>
  <progress v-else :aria-label="$t('emoji')" />
</template>
