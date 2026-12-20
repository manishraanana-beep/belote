import test from "node:test";
import assert from "node:assert/strict";
globalThis.localStorage ??= {getItem:()=>null};
const { patchDesktopGame, reconcileCardNodes } = await import("../public/cards-motion.js");
// Minimal DOM double: records any detachment/move of a retained card or game anchor.
class El {
  constructor(cls="", card=null, kids=[]) { this.className=cls; this.dataset=card?{card}:{}; this.childNodes=[]; this.attrs=new Map(); this.moves=0; this.removals=0; this.parentElement=null; for(const k of kids)this.insertBefore(k,null); }
  get children(){return this.childNodes}
  get firstChild(){return this.childNodes[0]??null}
  get nextSibling(){const p=this.parentElement;if(!p)return null;return p.childNodes[p.childNodes.indexOf(this)+1]??null}
  matches(s){return s.startsWith(".")&&this.className.split(/\s+/).includes(s.slice(1))}
  get classList(){return {contains:s=>this.matches("."+s),add:s=>{if(!this.matches("."+s))this.className+=" "+s}}}
  insertBefore(node,before){if(node===before)return node;if(node.parentElement){const p=node.parentElement;p.childNodes.splice(p.childNodes.indexOf(node),1);node.moves++}const i=before?this.childNodes.indexOf(before):this.childNodes.length;assert.ok(i>=0);this.childNodes.splice(i,0,node);node.parentElement=this;return node}
  remove(){if(this.parentElement){const p=this.parentElement;p.childNodes.splice(p.childNodes.indexOf(this),1);this.parentElement=null;this.removals++}}
  getAttribute(k){return this.attrs.get(k)??null}setAttribute(k,v){this.attrs.set(k,v)}removeAttribute(k){this.attrs.delete(k)}
}
const el=(cls,kids=[],card=null)=>new El(cls,card,kids);
const card=(kind,c,extra="")=>el(kind+" "+extra,[],c);
function frame(hand,played,collecting=false){
  const h=el("hand n"+hand.length,hand.map((c,i)=>card("hcard",c,"c"+i)));
  const t=el("trick"+(collecting?" collecting to1":""),played.map((c,i)=>card("tcard",c,"p"+i)));
  const center=el("center",[t]);const arena=el("arena",[el("felt"),el("seat p1"),center]);const dock=el("dock",[h,el("status-row")]);
  const root=el("screen game",[el("ambient"),el("game-top"),arena,dock]);
  return {root,arena,dock,h,t};
}
test("desktop : même main et même pli restent attachés lors de mises à jour rapides",()=>{
  const f=frame(["AH","7S","JC"],["QD"]);
  const hand=f.h.children.slice(), pile=f.t.firstChild;
  pile.classList.add("flying");
  const before=hand.map(x=>x.moves);
  for(let i=0;i<10;i++){
    const fresh=frame(["AH","7S","JC"],["QD"]);
    assert.equal(patchDesktopGame(f.root,fresh.root),true);
    assert.deepEqual(f.h.children,hand);
    assert.equal(f.t.firstChild,pile);
    assert.equal(pile.classList.contains("flying"),true);
    assert.deepEqual(hand.map(x=>x.moves),before);
  }
  assert.equal(pile.removals,0);
  assert.equal(f.h.removals,0);
  assert.equal(f.t.removals,0);
});
test("desktop : la carte envoyée disparaît de la main et son animation survit à l'ACK et au ramassage",()=>{
  const f=frame(["AH","7S","JC"],["QD"]), kept=f.h.children[2];
  patchDesktopGame(f.root,frame(["AH","JC"],["QD","7S"]).root);
  const played=f.t.children[1];played.classList.add("flying");
  patchDesktopGame(f.root,frame(["AH","JC"],["QD","7S"]).root);
  assert.equal(f.h.children[1],kept);assert.ok(!f.h.children.some(x=>x.dataset.card==="7S"));
  assert.equal(f.t.children[1],played);assert.ok(played.classList.contains("flying"));
  played.classList.add("seen");
  let targeted=0;
  patchDesktopGame(f.root,frame(["AH","JC"],["QD","7S"],true).root, old=>{assert.equal(old,f.t);assert.equal(old.matches(".collecting"),false);targeted++});
  assert.equal(targeted,1);assert.ok(f.t.matches(".collecting"));assert.equal(f.t.children[1],played);
  patchDesktopGame(f.root,frame(["AH","JC"],["QD","7S"],true).root,()=>targeted++);
  assert.equal(targeted,1);
});
test("tri de main : identités conservées quand l'ordre change",()=>{
  const hand=el("hand",[card("hcard","AH"),card("hcard","7S"),card("hcard","JC")]);
  const old=hand.children.slice();
  const fresh=el("hand",[card("hcard","JC","c0"),card("hcard","AH","c1"),card("hcard","7S","c2")]);
  reconcileCardNodes(hand,fresh);
  assert.deepEqual(hand.children,[old[2],old[0],old[1]]);
  assert.equal(old[0].className,"hcard c1");
});
