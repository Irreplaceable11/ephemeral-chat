<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { X } from "lucide-vue-next";
defineProps<{ title: string }>();
defineEmits<{ close: [] }>();
const dialog = ref<HTMLDialogElement>();
const previous = document.activeElement;
onMounted(() => dialog.value?.showModal());
onBeforeUnmount(() => {
  dialog.value?.close();
  if (previous instanceof HTMLElement && previous.isConnected)
    previous.focus({ preventScroll: true });
});
</script>
<template>
  <dialog ref="dialog" :aria-label="title" @cancel.prevent="$emit('close')">
    <div class="row">
      <h2>{{ title }}</h2>
      <button class="icon" :aria-label="$t('close')" @click="$emit('close')">
        <X />
      </button>
    </div>
    <slot />
  </dialog>
</template>
