import test from "node:test";
import assert from "node:assert/strict";
import { divisionFor, rankedResult } from "../src/divisions.js";
test("promotion and relegation", () => {
  assert.deepEqual(rankedResult(450, "paris", true), {points:550,delta:100,division:"cannes"});
  assert.deepEqual(rankedResult(550, "cannes", false), {points:450,delta:-100,division:"paris"});
});
test("zero floor and locked division", () => {
  assert.equal(rankedResult(0,"paris",false).points,0);
  assert.throws(()=>rankedResult(0,"vegas",true));
  assert.throws(()=>divisionFor(-1));
});
