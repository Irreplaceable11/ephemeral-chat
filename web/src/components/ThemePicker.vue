<script setup lang="ts">
import { onUnmounted, ref, watchEffect } from "vue";
import { ChevronDown, Monitor, Moon, Sun } from "lucide-vue-next";
const choices = {
  system: { name: "跟随系统", icon: Monitor },
  light: { name: "浅色", icon: Sun },
  dark: { name: "深色", icon: Moon },
};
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
  <label class="theme-picker" :title="'主题 · ' + choices[preference].name">
    <component :is="choices[preference].icon" aria-hidden="true" />
    <span aria-hidden="true">{{ choices[preference].name }}</span>
    <ChevronDown aria-hidden="true" />
    <select v-model="preference" aria-label="主题">
      <option v-for="(choice, key) in choices" :key="key" :value="key">
        {{ choice.name }}
      </option>
    </select>
  </label>
</template>
