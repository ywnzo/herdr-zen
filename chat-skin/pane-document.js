import { getDoc, inStep, setDoc } from "./hostpane.js";
import { focused, hc, panes, run, terminals } from "herdr";
import { swapTerminalWithChat } from "./pane-swap.js";

export async function editPanes(edit, cx, stillValid = () => true, ready = inStep) {
  for (let attempt = 0; attempt < 12 && stillValid(); attempt++) {
    const { value, version } = await getDoc();
    if (ready(value) && stillValid()) {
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
  const restore = adoption.map(key => `${key}=${labels[key]}`);
  let swap;
  async function rollback() {
    try {
      // The app may not have observed the write yet. Undo against the latest
      // version, guarded by the exact replacement identity rather than inStep.
      if (swap && !await editPanes(swap.undo, cx, undefined, () => true)) {
        throw new Error("The layout changed. Could not restore the terminal pane.");
      }
    } finally {
      if (restore.length && (await hc(["label", address, ...restore])).code !== 0) {
        throw new Error("Could not restore the terminal's pane labels.");
      }
    }
  }

  try {
    // If these survive the swap, Herdr adds the detached terminal back as a split.
    if (adoption.length) {
      const result = await hc(["label", address, ...adoption.map(key => `${key}=`)]);
      if (result.code !== 0) throw new Error("Could not detach the terminal from automatic pane adoption.");
    }
    swap = await editPanes(doc => swapTerminalWithChat(
      doc, pane.tab, pane.pane, address, { mod: "herdr-zen-chat", props },
    ), cx, () => focused()?.tab === pane.tab && stillValid());
    if (!swap) throw new Error("Could not switch this pane. The terminal is still running.");
    const { slot } = swap;
    for (let attempt = 0; attempt < 34; attempt++) {
      const current = panes();
      if (!current.some(item => item.terminal === address) &&
        current.some(item => item.pane === slot && item.tab === pane.tab && item.mod === "herdr-zen-chat")) {
        if (focused()?.tab === pane.tab && focused()?.pane !== slot) run("pane.focus", { pane: slot });
        return rollback;
      }
      await cx.sleep(attempt < 4 ? 20 : 100);
    }
    throw new Error("Herdr has not confirmed the replacement. The terminal is still running.");
  } catch (error) {
    await rollback();
    throw error;
  }
}
