"use strict";
window.addEventListener("message", event => {
    if (event.ports.length !== 1) return;
    const port = event.ports[0];
    const theme = event.data === "paper"
        ? { background: "#ffffff", foreground: "#1b1b1e", cursor: "#1f62d0" }
        : { background: "#0b0b0b", foreground: "#f5efe3", cursor: "#e6b99d" };
    document.body.style.background = theme.background;
    const term = new Terminal({
        theme, fontSize: 13, minimumContrastRatio: 4.5,
        scrollback: 3000, linkHandler: { activate() {} }
    });
    const fit = new FitAddon.FitAddon();
    term.loadAddon(fit);
    const host = document.getElementById("terminal");
    term.open(host);
    // Consume hyperlinks and clipboard sequences, including clipboard queries.
    for (const code of [8, 52]) term.parser.registerOscHandler(code, () => true);
    term.textarea.setAttribute("autocapitalize", "off");
    term.textarea.setAttribute("autocorrect", "off");
    // Some Android IMEs issue editing actions without a usable keydown.
    term.textarea.addEventListener("beforeinput", event => {
        if (event.isComposing) return;
        if (event.inputType === "deleteContentBackward" || event.inputType === "insertLineBreak") {
            event.preventDefault();
            term.input(event.inputType === "deleteContentBackward" ? "\x7f" : "\r");
        }
    });
    host.addEventListener("click", () => term.focus());
    term.onData(data => port.postMessage("i" + data));
    term.onBinary(data => port.postMessage("b" + btoa(data)));
    port.onmessage = ({ data }) => {
        const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
        term.write(bytes, () => port.postMessage("ack"));
    };
    let last;
    function resize() {
        if (!host.clientWidth || !host.clientHeight) return;
        fit.fit();
        const size = "s" + term.cols + "," + term.rows;
        if (last !== size) port.postMessage(size);
        last = size;
    }
    window.addEventListener("resize", resize);
    if (window.ResizeObserver) new ResizeObserver(resize).observe(host);
    resize();
}, { once: true });
