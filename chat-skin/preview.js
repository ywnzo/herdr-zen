import { appHome, exec } from "herdr";
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { stripReplyMetadata } from "./reply-metadata.js";

// A cold handoff has no renderer cache. Never mix provisional rows with
// host IDs, actions, dialogs or scroll state, or hold up connection startup.
export function loadPreview(view, props, cx) {
  const age = Date.now() - props.zenOpenedAt;
  if (!(age >= 0 && age < 10000) || !props.afterPid || !props.session) return;
  cx.spawn(async cx => {
    try {
      const file = `${appHome()}/mods/herdr-zen-chat/history-preview.py`;
      const result = await exec("python3", ["-I", file, props.provider, props.session], { timeout: 1000 });
      if (result.code || view.store.items.length || (view.store.loaded && !view.store.state.historyPending)) return;
      const rows = JSON.parse(result.stdout);
      if (!rows.length) return;
      view.zenPreview = rows;
      cx.notify();
    } catch { /* Optional: connection and history run independently. */ }
  });
}

export function previewPanel(view, t) {
  const messages = view.zenPreview.map(({kind, text}) => {
    const user = kind === "user";
    return div().text_size(14).line_height("21px")
      .when(user, e => e.bg(t.surface).rounded(8).px(12).py(8))
      .child(user ? text : stripReplyMetadata(text));
  });
  return v_flex().flex_1().min_h(0).overflow_hidden().justify_end().pb(18)
    .child(view.column(v_flex().flex_none().gap(14).children(messages)
      .child(div().text_size(12).text_color(t.muted).child("Recent messages · Loading full history…"))));
}
