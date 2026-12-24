import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { projectSleepStates, projectSleepPlan, ACTION, powerTick, TIMEOUT, KEEP, sleepDelay, quietChat } from './mods/herdr-zen/hibernate.js';
import { zenOperation, hostQuiet, verifiedFile, childFree } from './chat-skin/host-sleep.mjs';

const state = { provider:'pi', phase:'idle', sessionFile:'/saved', queue:{steering:[],followUp:[]} };
const view = {store:{state,loaded:true}, composer:{value:'',chips:[]}, conn:{status:'connected',pending:new Map()}, replacing:()=>false};
test('only hidden idle chats count down; Never disables automatic hibernation',()=>{
  assert.equal(sleepDelay(),0);
  for (const n of [0,15,30,60]) assert.equal(sleepDelay(n),n*60000);
  assert.equal(sleepDelay(1),0);
  assert.ok(quietChat(view,'idle',false));
  for (const status of ['working','blocked','done',undefined]) assert.ok(!quietChat(view,status,false));
  for (const composer of [{value:'draft'}, {chips:[{}]}]) assert.ok(!quietChat({...view,composer},'idle',false));
  assert.ok(!quietChat(view,'idle',true));
  for(const patch of [{phase:'working'},{phase:'compacting'},{dialog:{}},{editorText:'draft'},{queue:{steering:['later']}},{historyPending:true},{sessionFile:null}])
    assert.ok(!quietChat({...view,store:{loaded:true,state:{...state,...patch}}},'idle',false));
});
test('host independently refuses competing work, pending messages and unsupported providers',()=>{
  const h={state,lockedFile:'/saved',adapter:{alive:true},held:[],unconfirmed:new Map()};
  assert.ok(hostQuiet(h,'/saved'));
  for(const patch of [{lockedFile:'/other'},{busy:true},{expectRun:1},{held:[{}]},{unconfirmed:new Map([['1',{}]])},{state:{...state,provider:'other'}},{state:{...state,dialog:{}}}])
    assert.ok(!hostQuiet({...h,...patch},'/saved'));
  assert.ok(!hostQuiet(h,'/other'));
  assert.equal(verifiedFile('/not/a/session'),null);
  assert.ok(!childFree(-1));
});

test('30 minute uninterrupted inactivity, keep awake, Never and automatic wake', async () => {
  const calls = [], values = new Map([[TIMEOUT,30]]), tasks = [];
  const agent = {address:"t2",status:"idle"};
  const v = {...view, chat:"key", placeFrom:"doc", myPane:()=>({pane:"p"}),
    store:{loaded:true,state:{...state,zenPower:true}},
    conn:{...view.conn,hostTerminal:()=>agent,req:async name=>calls.push(name)}};
  const api = {shared:k=>values.get(k),setShared:(k,v)=>values.set(k,v),agents:()=>[agent],terminals:()=>[]};
  const tick = async (ms,shown=false)=>{
    if(v.zenIdle) v.zenIdle.since -= ms;
    powerTick(v,{spawn:fn=>tasks.push(fn({notify(){}}))},shown,api);
    await Promise.all(tasks);
  };
  await tick(0);
  await tick(1790000);
  await tick(10000,true);
  await tick(0);
  await tick(1800000 - 10000);
  agent.status="blocked"; await tick(20000);
  agent.status="idle"; await tick(0);
  values.set(KEEP+"key",true); await tick(1800000);
  values.clear(); await tick(0); values.set(TIMEOUT,0); await tick(1800000);
  assert.deepEqual(calls,[]);
  values.set(TIMEOUT,30); await tick(0); await tick(1800000);
  assert.deepEqual(calls,["zen_sleep"]);
  v.store.state.zenSleeping=true;
  await tick(0); await tick(0,true); await tick(0,true);
  assert.deepEqual(calls,["zen_sleep","zen_wake"]);
});

test('project indicator reflects actual sleeping sessions even when hidden and clears on wake',()=>{
  const sessions=[{space:"a",address:"t1",app:"zen-sleep",status:"idle"},
    {space:"a",address:"t2",app:"pi",status:"idle"},{space:"b",address:"t3",app:"pi",status:"working"}];
  const terms=["t2","t3"].map(address=>({address,argv:["/mods/herdr-zen-chat/herdr-chat-host/main.js"],
    labels:{"herdr-chat.chat":"chat"+address}}));
  const states=asleep=>projectSleepStates(sessions,terms,()=>asleep);
  assert.deepEqual(states(true).get("a"),{fraction:1,label:"All sessions hibernating"});
  assert.equal(states(true).has("b"),false);
  assert.deepEqual(states(false).get("a"),{fraction:0.5,label:"1 of 2 sessions hibernating"});
  sessions[0].app="pi";
  assert.equal(states(false).size,0);
});

test('only confirmed completed Chat subagents may follow a terminal into project sleep',()=>{
  const parent={address:"t1",space:"s",pane:"p",app:"pi",status:"idle"};
  const terms=[{address:"t1",created_ms:1},{address:"t2",parent:"t1",created_ms:42,state:"live",
    status:"done",die_with_parent:true,keep:false,labels:{"herdr-chat.role":"subagent"}}];
  const plan=confirmed=>projectSleepPlan("s",[parent],terms,()=>false,confirmed);
  const snapshot=plan();
  assert.equal(snapshot[0].children,"t2-42");
  terms[1].status="working";
  assert.deepEqual(plan(),[]);
  terms[1].status="done"; terms[1].created_ms++;
  assert.deepEqual(plan(snapshot),[]);
});

test('project sleep spans tabs, skips protected sessions and never adds new targets after confirmation',()=>{
  const rows=["pi","codex","pi","pi","pi","pi","pi","pi","pi","pi","pi","pi","pi"];
  const agents=rows.map((app,i)=>({app,address:"t"+i,space:i===3?"other":"s",tab:"tab"+i,
    pane:"p"+i,status:i===1?"done":i===4?"working":"idle"}));
  const terms=agents.map(({address},created_ms)=>({address,created_ms,labels:{}}));
  terms[5].parent="t0";
  terms[6].labels["herdr-zen.sleep"]="token";
  terms[7].labels["herdr-chat.tui"]="linked";
  for(const i of [2,8,9,10,11]){
    terms[i].labels["herdr-chat.chat"]="k"+i;
    terms[i].argv=[i===8?"/bin/herdr-chat-host":"/mods/herdr-zen-chat/herdr-chat-host/main.js"];
  }
  terms[11].argv=["/bin/sh"];
  agents[12].address=terms[12].address="remote/t12";
  const plan=confirmed=>projectSleepPlan("s",agents,terms,k=>[KEEP+"k9","herdr-zen.sleeping.k10"].includes(k),confirmed);
  const snapshot=plan();
  assert.deepEqual(snapshot.map(t=>[t.address,t.action]),[["t0","terminal"],["t1","terminal"],["t2","sleep"],["t8","upgrade"]]);
  agents[4].status="idle"; agents[1].space="other"; terms[2].created_ms++; agents[8].status="working";
  assert.deepEqual(plan(snapshot),[snapshot[0]]);
});

test('legacy restart is explicit, guarded and sleeps only the same conversation', async()=>{
  const agent={address:"t2",status:"done"}, calls=[], tasks=[], values=new Map();
  const v={...view,chat:"key",placeFrom:"doc",myPane:()=>({pane:"p"}),
    store:{loaded:true,state:{...state,sessionFile:"/saved.jsonl"}},
    conn:{...view.conn,o:{},welcome:{host:{pid:45}},hostTerminal:()=>agent,req:async name=>calls.push(name)},
    replaceHost:()=>calls.push("restart")};
  const api={shared:k=>values.get(k),setShared:(k,val)=>values.set(k,val),agents:()=>[agent],terminals:()=>[],
    notify:n=>calls.push(n.title),verify:async()=>true};
  const tick=async(action)=>{
    if(action) values.set(ACTION+"key",{action,address:agent.address,until:Date.now()+5000});
    powerTick(v,{spawn:fn=>tasks.push(fn({notify(){}}))},false,api);
    await Promise.all(tasks);
  };
  await tick(); await tick("sleep");
  assert.deepEqual(calls,[]);
  v.composer={value:"draft"}; await tick("upgrade");
  assert.equal(calls.length,1); assert.ok(!calls.includes("restart"));
  v.composer=view.composer; await tick("upgrade");
  assert.equal(calls.at(-1),"restart");
  agent.address="t3"; v.store.state.zenPower=true;
  await tick(); await tick();
  assert.equal(calls.at(-1),"zen_sleep");
  v.store.state.zenPower=false; await tick("upgrade");
  agent.address="t4"; v.store.state.zenPower=true; v.store.state.sessionFile="/different.jsonl";
  await tick();
  assert.equal(calls.filter(n=>n==="zen_sleep").length,1);
});

test('wake guards exact session identity and does not start a replacement file',async()=>{
  const tmp=mkdtempSync(join(tmpdir(),"zen-wake-"));
  try {
    const file=join(tmp,"session.jsonl");
    const save=id=>writeFileSync(file,JSON.stringify({type:"session",id})+"\n");
    save("original");
    const h={state:{...state,sessionFile:file,zenSleeping:true},zenIdentity:verifiedFile(file),
      set(p){Object.assign(this.state,p)},start(f,opts){this.started=[f,opts]},whenReady(){}};
    assert.ok(h.zenIdentity);
    save("other");
    await assert.rejects(zenOperation(h,"zen_wake",{}),/replaced/);
    assert.ok(!h.started);
    save("original");
    await zenOperation(h,"zen_wake",{});
    assert.deepEqual(h.started,[file,{agentGuard:true}]);
  } finally { rmSync(tmp,{recursive:true}); }
});
