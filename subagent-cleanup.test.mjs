import test from "node:test";
import assert from "node:assert/strict";
import { eligibleChild, quietChild } from "./chat-skin/subagent-cleanup.mjs";

const now = 900000;
const t = { address:"t2", parent:"t1", template:"pi-chat", pid:123, state:"live",
  die_with_parent:true, keep:false, rm:false, turn:2, news:2, seen:2, seen_ms:300000,
  status_ms:300000, status:{app:"pi",state:"done"}, reported:true,
  labels:{"herdr-chat.role":"subagent","herdr-chat.chat":"c-12345678","herdr-chat.provider":"pi"} };
const parent = {address:"t1",state:"live"};
function ok(patch={}, content={}, others=[]) {
  return eligibleChild([{...t,...patch},parent,...others],{spaces:[{tabs:[{root:{children:[{content}]}}]}]},
    "t2",123,"c-12345678",now);
}
test("only the same finished, seen, unkept Pi child outside the layout can exit",()=>{
  assert.ok(ok());
  assert.ok(ok({news:3,seen:3})); // A blocked turn can produce more than one notification.
  for(const patch of [{parent:null},{parent:"t9"},{pid:5},{address:"t3"},{template:"pi"},{keep:true},
    {rm:true},{die_with_parent:false},{news:3},{seen_ms:now-1},{status_ms:now-1},{reported:false},
    {labels:{...t.labels,"herdr-chat.role":"host"}},{labels:{...t.labels,"herdr-chat.chat":"c-87654321"}},
    ...["working","blocked","error","idle"].map(state=>({status:{app:"pi",state}}))])
    assert.equal(ok(patch),false);
  assert.equal(ok({},{terminal:"t2"}),false);
  assert.equal(ok({},{props:{chat:"c-12345678"}}),false);
  assert.equal(ok({},{},[{state:"live",parent:"t2"}]),false);
});
test("new work, queued messages, attached clients and transitions prevent cleanup",()=>{
  const h={lockedFile:"/saved",state:{provider:"pi",sessionFile:"/saved",phase:"idle"},
    adapter:{alive:true},held:[],unconfirmed:new Map(),dialogs:[]};
  assert.ok(quietChild(h,0));
  assert.ok(!quietChild(h,1));
  for (const patch of [{runActive:true},{zenRequests:1},{zenTransition:true},{dialogs:[{}]},
    {expectRun:true},{held:[{}]},{state:{...h.state,queue:{followUp:["next"]}}}])
    assert.ok(!quietChild({...h,...patch},0));
});
