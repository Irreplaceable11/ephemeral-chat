<script setup lang="ts">
defineProps<{ code: string }>();
</script>

<template>
  <details>
    <summary>核对安全码（可选）</summary>
    <code>{{ code }}</code>
    <small
      >请通过电话或当面核对。若两边不同，请结束会话。重连后仍显示首次握手的安全码。</small
    >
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
