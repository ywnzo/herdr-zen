import { getDoc, inStep, setDoc } from "./hostpane.js";
import { focused, hc, panes, run, terminals } from "herdr";
import { replaceTerminalWithChat } from "./pane-swap.js";

export async function editPanes(edit, cx, stillValid = () => true) {
  for (let attempt = 0; attempt < 12 && stillValid(); attempt++) {
    const { value, version } = await getDoc();
    if (inStep(value) && stillValid()) {
      const result = edit(value);
      if (!result) return null;
      try {
        await setDoc(value, version);
        return result;
      } catch (error) {
        if (error?.kind !== "conflict") throw error;
      }
    }
    await cx.sleep(100);
  }
  return null;
}

export async function replaceInCurrentTab(address, pane, props, cx, stillValid = () => true) {
  if (!pane || pane.tab !== focused()?.tab) throw new Error("Focus the terminal's tab first.");
  const labels = terminals().find(item => item.address === address)?.labels;
  const adoption = ["herdr.space", "herdr.tab"].filter(key => labels?.[key]);
  // If these survive the swap, Herdr adds the detached terminal back as a split.
  if (adoption.length) {
    const result = await hc(["label", address, ...adoption.map(key => `${key}=`)]);
    if (result.code !== 0) throw new Error("Could not detach the terminal from automatic pane adoption.");
  }
  let slot;
  try {
    slot = await editPanes(doc => replaceTerminalWithChat(
      doc, pane.tab, pane.pane, address, { mod: "herdr-zen-chat", props },
    ), cx, () => focused()?.tab === pane.tab && stillValid());
  } finally {
    if (!slot && adoption.length) await hc(["label", address, ...adoption.map(key => `${key}=${labels[key]}`)]);
  }
  if (!slot) throw new Error("Could not switch this pane. The terminal is still running.");
  for (let attempt = 0; attempt < 30; attempt++) {
    const current = panes();
    if (!current.some(item => item.terminal === address) &&
      current.some(item => item.pane === slot && item.tab === pane.tab && item.mod === "herdr-zen-chat")) {
      if (focused()?.tab === pane.tab && focused()?.pane !== slot) run("pane.focus", { pane: slot });
      return slot;
    }
    await cx.sleep(100);
  }
  throw new Error("Herdr has not confirmed the replacement. The terminal is still running.");
}
