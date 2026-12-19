import test from "node:test";
import assert from "node:assert/strict";
import { consumeAccess } from "../src/play-access.js";
const day = "2026-12-19";
test("free games before paid access", () => {
 let state = { paid: 2 };
 for(let i=0;i<5;i++) state=consumeAccess(state,{day});
 assert.deepEqual(state,{day,used:5,paid:2});
 assert.equal(consumeAccess(state,{day}).paid,1);
});
test("daily reset preserves purchased access", () => {
 assert.deepEqual(consumeAccess({day,used:5,paid:3},{day:"2026-12-20"}),{day:"2026-12-20",used:1,paid:3});
});
test("unlimited access consumes nothing", () => {
 assert.deepEqual(consumeAccess({day,used:5,paid:0},{day,unlimited:true}),{day,used:5,paid:0});
 assert.throws(()=>consumeAccess({day,used:5,paid:0},{day}));
});
