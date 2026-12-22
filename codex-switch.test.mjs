import test from "node:test";
import { execFileSync } from "node:child_process";

test("Codex binds only the foreground owner and an exact saved rollout, never a newer sibling", () => {
  execFileSync("python3", ["-I", "-B", "-c", `
import runpy, tempfile, json
from pathlib import Path
api = runpy.run_path("chat-skin/codex-session.py")
uid = "00000000-0000-0000-0000-000000000001"
other = uid[:-1]+"2"
def word(pid, start, id):
    return {"record":{"owner":{"pid":pid,"start":start},"argv":["codex","resume",id]}}
words = [word(50,101,uid),word(51,105,other)]
identity = api["identity"]
assert identity(words,50,101,["codex"]) == uid
assert identity(words,50,102,["codex"]) is None
assert identity([],50,101,["codex","resume",uid]) is None
assert identity(words,50,102,["codex","resume",uid]) is None
assert identity(words,50,101,["codex","resume",other]) == uid
assert identity(words+[word(50,101,other)],50,101,["codex"]) is None
gone = word(50,101,uid)
gone["record"]["gone_since"] = 1
assert identity([gone],50,101,["codex","resume",uid]) is None
assert identity([],50,101,["codex","resume","--last"]) is None
with tempfile.TemporaryDirectory() as root:
    base = Path(root)/"2026/01/01"
    base.mkdir(parents=True)
    for id in (uid, other):
        file = base/f"rollout-old-{id}.jsonl"
        file.write_text(json.dumps({"type":"session_meta","payload":{"id":id}})+"\\n"+json.dumps({"type":"turn_context","payload":{"model":"m","effort":"high"}})+"\\n")
    found = api["rollout"](Path(root),uid)
    assert uid in found["session"] and found["model"]=="openai/m" and found["thinking"]=="high"
    assert not api["rollout"](Path(root),other[:-1]+"3")
    file.write_text(json.dumps({"type":"session_meta","payload":{"id":uid}}))
    assert not api["rollout"](Path(root),other)
`], {stdio:"pipe"});
});
