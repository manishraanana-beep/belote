import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";
import { createApp } from "../src/server.js";
import { view } from "../src/engine.js";
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms=5000) {
  const end=Date.now()+ms;
  while(Date.now()<end){const v=fn();if(v)return v;await sleep(10)}
  throw Error("Attente expirée");
}
async function setup(dailyChallengeEnabled = true) {
  const dir=mkdtempSync(join(tmpdir(),"belote-daily-"));
  const app=createApp({dataDir:dir,tickMs:10,botDelay:25,matchWaitMs:0,dailyChallengeEnabled});
  await new Promise(r=>app.server.listen(0,"127.0.0.1",r));
  const base="http://127.0.0.1:"+app.server.address().port, sockets=[];
  async function connect(token) {
    const c={token,state:null,replies:new Map()};
    c.ws=new WebSocket(base.replace("http","ws")+"/ws",{headers:{Authorization:"Bearer "+token,Origin:base}});
    sockets.push(c.ws);
    c.ws.on("message",raw=>{const m=JSON.parse(raw);if(m.type==="state")c.state=m;else c.replies.set(m.id,m)});
    await until(()=>c.state);
    c.command=async(type,data={},expected="ack")=>{
      const id=randomUUID();
      c.ws.send(JSON.stringify({id,type,data}));
      const m=await until(()=>c.replies.get(id));
      assert.equal(m.type,expected,m.message);
      return m;
    };
    return c;
  }
  async function member() {
    const r=await fetch(base+"/api/auth/register",{method:"POST",headers:{"Content-Type":"application/json",Origin:base},body:JSON.stringify({name:"Test "+randomUUID().slice(0,8),email:randomUUID()+"@example.com",password:"TestPassword123!"})});
    assert.equal(r.status,200);
    return connect(r.headers.get("x-session-token"));
  }
  async function close(){for(const ws of sockets)ws.terminate();await app.close();rmSync(dir,{recursive:true,force:true})}
  return {app,member,connect,close};
}
test("donne quotidienne : tentative orpheline, pause, reprise et annonce",async()=>{
  const f=await setup();
  try{
    const a=await f.member(),b=await f.member();
    await b.command("dailyDeal");
    await until(()=>b.state.table?.game);
    const p=f.app.db.players[a.state.player.id],bt=f.app.db.tables[b.state.table.id];
    p.dailyDeal={day:bt.dailyDay,tableId:"ancienne-table-supprimee"};
    await a.command("dailyDeal");
    await until(()=>a.state.table?.game);
    const id=a.state.table.id, gameId=a.state.table.gameId, initial=a.state.table.game.hand.slice(), v=a.state.table.game.version;
    assert.deepEqual(initial,b.state.table.game.hand,"mêmes cartes pour tous");
    await a.command("leave");
    await until(()=>!a.state.table&&a.state.player.dailyDeal.resumable);
    assert.equal(f.app.db.tables[id].dailyPaused,true);
    await sleep(90);
    assert.equal(f.app.db.tables[id].game.version,v);
    await a.command("dailyDeal");
    await until(()=>a.state.table?.id===id);
    assert.equal(a.state.table.gameId,gameId);
    assert.deepEqual(a.state.table.game.hand,initial);
    await a.command("action",{version:a.state.table.game.version,action:{type:"bid",amount:100,suit:"H"}});
    assert.ok(f.app.db.tables[id].game.auction.some(x=>x.seat===0&&x.type==="bid"&&x.amount===100&&x.suit==="H"));
    // Perdre la connexion ne doit pas transformer la tentative en partie de robots.
    a.ws.terminate();
    await sleep(100);
    const after=f.app.db.tables[id].game.version;
    await sleep(150);
    assert.equal(f.app.db.tables[id].game.version,after);
    const resumed=await f.connect(a.token);
    assert.equal(resumed.state.table.id,id);
    assert.equal(resumed.state.table.gameId,gameId);
  }finally{await f.close()}
});
test("donne quotidienne : résultat unique, replay gratuit sans modification du classement",async()=>{
  const f=await setup();
  try{
    const a=await f.member();
    await a.command("dailyDeal");
    await until(()=>a.state.table?.game);
    const t=f.app.db.tables[a.state.table.id], p=f.app.db.players[a.state.player.id], cards=[...a.state.table.game.hand];
    await a.command("action",{version:t.game.version,action:{type:"bid",amount:250,suit:"S"}});
    const finish=async table=>{
      const end=Date.now()+6000;
      while(table.game.phase!=="finished"&&Date.now()<end){
        const g=table.game;
        if(g.phase==="counter"){g.counterDeadline=Date.now()-1;}
        else if(g.turn===0&&g.phase==="bidding")await a.command("action",{version:g.version,action:{type:g.contract?"pass":"bid",amount:250,suit:"S"}});
        else if(g.turn===0&&g.phase==="playing"&&g.hands[0].length>1)await a.command("action",{version:g.version,action:{type:"play",card:view(g,0).legal[0]}});
        else {table.botAt=0;table.lastCardAt=0;}
        await sleep(12);
      }
      assert.equal(table.game.phase,"finished");
      await until(()=>a.state.table?.game?.phase==="finished");
    };
    await finish(t);
    const score=p.dailyDeal.score;
    assert.ok(Number.isFinite(score));
    assert.equal(a.state.player.dailyDeal.completed,true);
    assert.equal(a.state.player.dailyDeal.position,1);
    assert.equal(a.state.player.dailyDeal.total,1);
    assert.equal(p.stats.games,0);
    await a.command("leave");
    await a.command("dailyDeal",{},"error");
    await a.command("dailyDeal",{replay:true});
    await until(()=>a.state.table?.game?.phase==="bidding");
    const replay=f.app.db.tables[a.state.table.id];
    assert.equal(replay.dailyReplay,true);
    assert.deepEqual(a.state.table.game.hand,cards);
    await finish(replay);
    assert.equal(p.dailyDeal.score,score);
    assert.equal(p.dailyDeal.tableId,t.id);
    assert.equal(a.state.player.dailyDeal.total,1);
    assert.equal(a.state.table.result.replay,true);
  }finally{await f.close()}
});

test("Donne du jour désactivée : ancien client refusé, série et jeu normal conservés",async()=>{
  const f=await setup(false);
  try{
    const a=await f.member();
    assert.equal(a.state.player.dailyDeal,undefined);
    assert.deepEqual(a.state.player.winSeries,{current:0,best:0});
    const rejected=await a.command("dailyDeal",{},"error");
    assert.match(rejected.message,/plus disponible/);
    await a.command("dailyDeal",{replay:true},"error");
    assert.equal(a.state.table,null);
    await a.command("practice");
    await until(()=>a.state.table?.game?.phase==="bidding" && a.state.table.game.turn===0);
    const g=a.state.table.game;
    const amount=g.contract ? 250 : 100;
    await a.command("action",{version:g.version,action:{type:"bid",amount,suit:"H"}});
    assert.ok(f.app.db.tables[a.state.table.id].game.auction.some(x=>x.seat===0&&x.type==="bid"&&x.amount===amount&&x.suit==="H"));
  }finally{await f.close()}
});
