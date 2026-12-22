// Progression cosmétique indépendante du classement, attribuée uniquement côté serveur.
import { membershipBenefits } from "./membership.js";
const THEMES = [
  ["paris", "Soirées parisiennes", "/decor/ville-paris-740.webp"],
  ["monaco", "Élégance de Monaco", "/decor/ville-monaco-740.webp"],
  ["dubai", "Palais d’Orient", "/decor/ville-dubai-740.webp"],
  ["cannes", "Riviera", "/decor/ville-cannes-hd.webp"],
];
const TIERS = {free:0,prestige:1,royal:2};
const MAX = 30;
const emoji = n => "emo-" + String((n % 20) + 1).padStart(2,"0");
export function seasonDefinition(now = Date.now()) {
  const d = new Date(now), y = d.getUTCFullYear(), m = d.getUTCMonth();
  const offset = ((y - 2026) * 12 + m - 11);
  const n = ((offset % THEMES.length) + THEMES.length) % THEMES.length;
  const [city,name,art] = THEMES[n];
  const start = Date.UTC(y,m,1), end = Date.UTC(y,m+1,1);
  const ids = Array.from({length:9},(_,i)=>emoji(((offset*7 % 20)+20)%20+i));
  const reward = (at,tier,id) => ({at,tier,id});
  const rewards = [
    reward(2,"free",ids[0]),reward(5,"free",ids[1]),reward(10,"free",ids[2]),
    reward(1,"prestige",ids[3]),reward(3,"prestige","felt-"+city),reward(4,"prestige",ids[4]),reward(6,"prestige","back-"+city),
    reward(7,"prestige",ids[5]),reward(8,"prestige",ids[6]),reward(9,"prestige","frame-v-"+city),
    reward(2,"royal","frame-dore"),reward(4,"royal",ids[7]),reward(6,"royal","effect-confettis"),
    reward(8,"royal",ids[8]),reward(10,"royal","frame-couronne-shop"),
  ].sort((a,b)=>a.at-b.at || TIERS[a.tier]-TIERS[b.tier]);
  return {id:new Date(start).toISOString().slice(0,7),start,end,city,name,art,rewards};
}
function recordFor(p,s,create=false) {
  if (create) return ((p.seasons ??= {})[s.id] ??= {games:0,seen:[],claims:[],choice:null});
  return p.seasons?.[s.id] ?? {games:0,seen:[],claims:[],choice:null};
}
const tierOf = (p,now) => membershipBenefits(p.membership,now).id;
export function seasonEligible(p,t,g) {
  return !!(p.accountId && !t.practice && !t.money && !t.dailyDay && (g.rules?.target ?? t.rules?.target ?? 0)>=750 && g.history?.length);
}
function rewardItem(shop,p,id) {
  const it = shop.item(id);
  if(!it) throw Error("Récompense inconnue");
  return {id,name:it.name,kind:it.kind,img:it.img ?? null,owned:shop.owns(p,id)};
}
export function claimSeason(p,shop,now=Date.now()) {
  if(!p.accountId) return [];
  const s=seasonDefinition(now), r=recordFor(p,s,true), tier=tierOf(p,now), granted=[];
  for(const item of s.rewards) {
    if(r.games < item.at*3 || TIERS[tier]<TIERS[item.tier] || r.claims.includes(item.id)) continue;
    if(!shop.owns(p,item.id)) {shop.grant(p,item.id); granted.push(item.id);}
    r.claims.push(item.id);
  }
  return granted;
}
export function recordSeason(p,gameId,eligible,shop,now=Date.now()) {
  if(!eligible || !p.accountId || !gameId) return {xp:0,granted:[]};
  const s=seasonDefinition(now), r=recordFor(p,s,true);
  if(r.games>=MAX || r.seen.includes(gameId)) return {xp:0,granted:[]};
  r.seen.push(gameId); r.games++;
  return {xp:100,granted:claimSeason(p,shop,now)};
}
function choices(s) {
  const prior=seasonDefinition(s.start-1);
  return ["felt-"+prior.city,"back-"+prior.city,"frame-v-"+prior.city,"frame-etoile","effect-feu"];
}
export function chooseSeason(p,id,shop,now=Date.now()) {
  if(!p.accountId || tierOf(p,now)!=="royal") throw Error("Réservé au Pass Royal actif");
  const s=seasonDefinition(now), r=recordFor(p,s,true);
  if(r.choice) throw Error("Votre cadeau Royal a déjà été choisi pour ce mois");
  if(!choices(s).includes(id) || shop.owns(p,id)) throw Error("Choisissez un objet disponible dans la collection");
  shop.grant(p,id); r.choice=id;
}
export function seasonView(p,shop,now=Date.now()) {
  const s=seasonDefinition(now),r=recordFor(p,s),tier=tierOf(p,now),level=Math.floor(r.games/3);
  return {...s,games:r.games,xp:r.games*100,level,maxGames:MAX,tier,
    rewards:s.rewards.map(x=>({...x,...rewardItem(shop,p,x.id),unlocked:level>=x.at,eligible:TIERS[tier]>=TIERS[x.tier],claimed:r.claims.includes(x.id)})),
    choice:r.choice,choices:choices(s).map(id=>rewardItem(shop,p,id)),
    archive:[1,2,3].map(i=>{const date=new Date(s.start);date.setUTCMonth(date.getUTCMonth()-i);const old=seasonDefinition(+date);return {id:old.id,name:old.name,art:old.art,level:Math.floor((p.seasons?.[old.id]?.games??0)/3)};})
  };
}
