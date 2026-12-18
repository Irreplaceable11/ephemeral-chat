<script setup lang="ts">
defineProps<{ code: string }>();
</script>

<template>
  <details>
    <summary>{{ $t("verify") }}</summary>
    <code>{{ code }}</code>
    <small>{{ $t("verifyHint") }}</small>
  </details>
</template>

<style scoped>
summary {
  cursor: pointer;
}
code {
  display: block;
  margin: 0.6rem 0;
  overflow-wrap: anywhere;
  user-select: all;
  line-height: 1.6;
}
</style>
