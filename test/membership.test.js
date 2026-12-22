import test from "node:test";
import assert from "node:assert/strict";
import { MEMBERSHIPS, membershipBenefits } from "../src/membership.js";
test("all tiers have unlimited play",()=> {
 for(const tier of Object.values(MEMBERSHIPS)) assert.equal(tier.unlimitedPlay,true);
});
test("expired membership returns to free",()=> {
 assert.equal(membershipBenefits({tier:"royal",until:100},100).id,"free");
 assert.equal(membershipBenefits({tier:"royal",until:100},99).coach,true);
 assert.equal(membershipBenefits({tier:"prestige",until:100},99).ads,false);
});
