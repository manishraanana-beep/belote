import test from "node:test";
import assert from "node:assert/strict";
import { divisionFor, rankedResult, INITIAL_RATING, qualificationResult } from "../src/divisions.js";
test("promotion and relegation", () => {
  assert.deepEqual(rankedResult(450, "paris", true), {points:550,delta:100,division:"cannes"});
  assert.deepEqual(rankedResult(550, "cannes", false), {points:450,delta:-100,division:"paris"});
});
test("zero floor and locked division", () => {
  assert.equal(divisionFor(199), undefined);
  assert.equal(divisionFor(200).id, "paris");
  assert.throws(()=>rankedResult(199,"paris",true));
  assert.deepEqual(rankedResult(200,"paris",false), {points:150,delta:-50,division:null});
  assert.throws(()=>rankedResult(0,"vegas",true));
  assert.throws(()=>divisionFor(-1));
});

test("free qualification", () => {
  assert.equal(INITIAL_RATING, 200);
  assert.deepEqual(qualificationResult(150,true), {points:200,delta:50,division:"paris"});
  assert.equal(qualificationResult(150,false).points,150);
  assert.throws(()=>qualificationResult(200,true));
});
