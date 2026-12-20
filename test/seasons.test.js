import {test} from "node:test";
import assert from "node:assert/strict";
import {createShop} from "../src/shop.js";
import {seasonDefinition,recordSeason,seasonView,seasonEligible,claimSeason,chooseSeason} from "../src/seasons.js";
const now = Date.UTC(2026,11,20), january=Date.UTC(2027,0,1);
const player = () => ({accountId:"account",progress:{owned:{}}});
const shop = () => createShop({db:{},economy:{}});
const games = (p,s,n,t=now) => {for(let i=0;i<n;i++) recordSeason(p,"game-"+i,true,s,t);};
test("French month, 10 levels, 15 distinct existing cosmetics per rotation",()=>{
 const s=shop();
 for(let i=0;i<24;i++){const d=seasonDefinition(Date.UTC(2026,11+i,1));assert.equal(d.rewards.length,15);assert.equal(new Set(d.rewards.map(x=>x.id)).size,15);assert.equal(d.rewards.filter(x=>x.tier==="free").length,3);assert.ok(d.rewards.every(x=>s.item(x.id)&&x.at>=1&&x.at<=10));}
 assert.equal(seasonDefinition(now).name,"Soirées parisiennes");assert.equal(seasonDefinition(january).name,"Élégance de Monaco");
});
test("completed matches award 100 XP once, roll over monthly, cosmetics retained",()=>{
 const p=player(),s=shop();assert.equal(recordSeason(p,"one",true,s,now).xp,100);assert.equal(recordSeason(p,"one",true,s,now).xp,0);
 games(p,s,30);let v=seasonView(p,s,now);assert.equal(v.xp,3000);assert.equal(v.level,10);assert.equal(v.rewards.filter(x=>x.claimed).length,3);
 assert.equal(recordSeason(p,"extra",true,s,now).xp,0);const owned=Object.keys(p.progress.owned);assert.equal(owned.length,3);
 assert.equal(seasonView(p,s,january).xp,0);assert.ok(owned.every(id=>s.owns(p,id)));
});
test("free, Prestige and Royal entitlement with retroactive claims; expiration is respected",()=>{
 const p=player(),s=shop();games(p,s,30);p.membership={tier:"prestige",until:january};assert.equal(claimSeason(p,s,now).length,7);
 p.membership.tier="royal";assert.equal(claimSeason(p,s,now).length,5);assert.equal(Object.keys(p.progress.owned).length,15);
 assert.equal(claimSeason(p,s,now).length,0);assert.equal(seasonView(p,s,january).tier,"free");
});
test("Royal gift safe against forged item, duplicate choice and expired membership",()=>{
 const p=player(),s=shop();const id=seasonView(p,s,now).choices[0].id;
 assert.throws(()=>chooseSeason(p,id,s,now));p.membership={tier:"royal",until:january};
 assert.throws(()=>chooseSeason(p,"foo",s,now));chooseSeason(p,id,s,now);assert.ok(s.owns(p,id));assert.throws(()=>chooseSeason(p,seasonView(p,s,now).choices[1].id,s,now));assert.throws(()=>chooseSeason(p,id,s,january));
});
test("guest, practice, money, incomplete and short games not eligible",()=>{
 const p=player(),g={rules:{target:750},history:[{}]},t={};assert.equal(seasonEligible(p,t,g),true);
 for(const table of [{practice:true},{money:{}},{dailyDay:"x"}])assert.equal(seasonEligible(p,table,g),false);
 assert.equal(seasonEligible({},t,g),false);assert.equal(seasonEligible(p,t,{...g,history:[]}),false);assert.equal(seasonEligible(p,t,{...g,rules:{target:100}}),false);
});
