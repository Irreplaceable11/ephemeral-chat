import { createApp } from "vue";
import App from "./App.vue";
import "./style.css";

function mount() {
  const invite = location.pathname.match(/^\/r\/([^/]+)$/)?.[1] ?? "";
  let secret = location.hash.match(/^#secret=([\w-]{43})$/)?.[1] ?? "";
  if (location.hash || location.search)
    history.replaceState(null, "", location.pathname);
  if (document.body.hasAttribute("data-gone")) {
    secret = "";
    history.replaceState(null, "", "/");
    return;
  }
  createApp(App, {
    invite,
    takeSecret: () => {
      const value = secret;
      secret = "";
      return value;
    },
  }).mount("#app");
}
mount();
