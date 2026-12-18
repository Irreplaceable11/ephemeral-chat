import { createApp } from "vue";
import App from "./App.vue";
import { i18n } from "./i18n";
import "./style.css";

function mount() {
  const invite = location.pathname.match(/^\/r\/([^/]+)$/)?.[1] ?? "";
  let secret = location.hash.match(/^#secret=([\w-]{43})$/)?.[1] ?? "";
  if (location.hash || location.search)
    history.replaceState(null, "", location.pathname);
  const gone = document.body.hasAttribute("data-gone");
  if (gone) {
    secret = "";
    document.querySelector(".expired-invite")?.remove();
  }
  createApp(App, {
    gone,
    invite: gone ? "" : invite,
    takeSecret: () => {
      const value = secret;
      secret = "";
      return value;
    },
  })
    .use(i18n)
    .mount("#app");
}
mount();
