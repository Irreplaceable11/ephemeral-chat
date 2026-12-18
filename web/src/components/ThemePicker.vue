<script setup lang="ts">
import { onUnmounted, ref, watchEffect } from "vue";
import { ChevronDown, Monitor, Moon, Sun } from "lucide-vue-next";
const choices = { system: Monitor, light: Sun, dark: Moon };
const preference = ref<keyof typeof choices>("system");
const media = window.matchMedia("(prefers-color-scheme: dark)");
const systemDark = ref(media.matches);
function sync() {
  systemDark.value = media.matches;
}
media.addEventListener("change", sync);
onUnmounted(() => media.removeEventListener("change", sync));
watchEffect(() => {
  document.documentElement.dataset.theme =
    preference.value === "system"
      ? systemDark.value
        ? "dark"
        : "light"
      : preference.value;
});
</script>
<template>
  <label
    class="picker theme-picker"
    :title="$t('theme') + ' · ' + $t(preference)"
  >
    <component :is="choices[preference]" aria-hidden="true" />
    <span aria-hidden="true">{{ $t(preference) }}</span>
    <ChevronDown aria-hidden="true" />
    <select v-model="preference" :aria-label="$t('theme')">
      <option v-for="(_, key) in choices" :key="key" :value="key">
        {{ $t(key) }}
      </option>
    </select>
  </label>
</template>
