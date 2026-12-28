import test from "node:test";
import assert from "node:assert/strict";
import { SHOP_ITEMS, EURO_OFFERS, CITY_COLLECTION, createShop, diamondsOf } from "../src/shop.js";

test("collection Signature : trois dos indépendants, achetables aux tarifs prévus", () => {
  const ids=["back-signature-or","back-signature-rubis","back-signature-emeraude"];
  const shop=createShop({db:{},economy:{}});
  const player={id:"signature-test",accountId:"account",diamonds:6};
  for(const id of ids) {
    const it=SHOP_ITEMS.find(x=>x.id===id);
    assert.equal(it.kind,"back");
    assert.equal(it.ville,null);
    assert.equal(diamondsOf(it),2);
    assert.equal(it.img,"/shop/backs/"+id+".webp");
    assert.equal(EURO_OFFERS.find(o=>o.id==="offer-"+id).priceCents,99);
    assert.equal(shop.view(player).items.find(x=>x.id===id).owned,false);
    shop.buyDiamonds(player,id);
    assert.equal(shop.view(player).items.find(x=>x.id===id).owned,true);
    assert.throws(()=>shop.buyDiamonds(player,id),/possédez déjà/);
  }
  assert.equal(player.diamonds,0);
  const cityBacks={paris:"vert",cannes:"bleu",monaco:"violet",dubai:"rouge",vegas:"ivoire"};
  for(const [city,color] of Object.entries(cityBacks)) {
    assert.equal(SHOP_ITEMS.find(x=>x.id==="back-"+city).img,"/shop/backs/back-"+color+".webp");
    assert.equal(CITY_COLLECTION[city].length,3);
  }
});
