import { ref, watch, watchEffect } from "vue";
import { createI18n } from "vue-i18n";
import { zh, en } from "./messages";

const storageKey = "pianyu.language";
type Language = "zh-CN" | "en" | "auto";
function savedLanguage(): Language {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved === "zh-CN" || saved === "en") return saved;
  } catch {
    // Storage may be disabled.
  }
  return "auto";
}
function browserLanguage(): "zh-CN" | "en" {
  for (const tag of navigator.languages.length
    ? navigator.languages
    : [navigator.language]) {
    if (/^zh(-|$)/i.test(tag)) return "zh-CN";
    if (/^en(-|$)/i.test(tag)) return "en";
  }
  return "en";
}
export const language = ref(savedLanguage());
const preferred = ref(browserLanguage());
window.addEventListener("languagechange", () => {
  preferred.value = browserLanguage();
});
watch(language, (value) => {
  try {
    if (value === "auto") localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, value);
  } catch {
    // Keep the selection for this page even without persistent storage.
  }
});
export const i18n = createI18n({
  legacy: false,
  locale: "en",
  fallbackLocale: "en",
  messages: { "zh-CN": zh, en },
});
watchEffect(() => {
  const locale = language.value === "auto" ? preferred.value : language.value;
  i18n.global.locale.value = locale;
  document.documentElement.lang = locale;
  document.title = i18n.global.t("home");
});
