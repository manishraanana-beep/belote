import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { verifyGooglePurchase } from "../src/purchases.js";

// Clé de test générée à la volée : aucun secret réel, aucun appel réseau.
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const env = {
  GOOGLE_PLAY_PACKAGE: "com.beloteprestige.app",
  GOOGLE_PLAY_SERVICE_ACCOUNT: JSON.stringify({ client_email: "test@example.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }),
};

// Faux Google : jeton OAuth, lecture de l'achat, reconnaissance. On garde la trace des appels.
function fakeGoogle(purchase, { ackOk = true } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push(`${init.method ?? "GET"} ${String(url).replace(/^https:\/\/[^/]+/, "")}`);
    if (String(url).includes("oauth2.googleapis.com")) return { ok: true, json: async () => ({ access_token: "t" }) };
    if (String(url).endsWith(":acknowledge")) return { ok: ackOk, json: async () => ({}) };
    return { ok: true, json: async () => purchase };
  };
  return { fetchImpl, calls };
}

test("Google Play : un achat non reconnu est reconnu (acknowledge), jamais consommé", async () => {
  const { fetchImpl, calls } = fakeGoogle({ purchaseState: 0, acknowledgementState: 0, consumptionState: 0, orderId: "GPA.1" });
  const tx = await verifyGooglePurchase({ productId: "offer_frame_dore", purchaseToken: "tok" }, env, fetchImpl);
  assert.deepEqual(tx, { provider: "google", transactionId: "GPA.1", packId: "offer-frame-dore" });
  assert.ok(calls.some((c) => c.startsWith("POST") && c.endsWith("/tokens/tok:acknowledge")));
  assert.ok(!calls.some((c) => c.includes(":consume")));
});

test("Google Play : un achat déjà reconnu n'est pas reconnu une seconde fois", async () => {
  const { fetchImpl, calls } = fakeGoogle({ purchaseState: 0, acknowledgementState: 1, orderId: "GPA.2" });
  await verifyGooglePurchase({ productId: "offer_pack_bistrot", purchaseToken: "tok2" }, env, fetchImpl);
  assert.ok(!calls.some((c) => c.includes(":acknowledge") || c.includes(":consume")));
});

test("Google Play : échec de la reconnaissance → erreur (le client pourra réessayer), paiement en attente refusé", async () => {
  const bad = fakeGoogle({ purchaseState: 0, acknowledgementState: 0, orderId: "GPA.3" }, { ackOk: false });
  await assert.rejects(verifyGooglePurchase({ productId: "offer_emo_02", purchaseToken: "tok3" }, env, bad.fetchImpl), /Google Play indisponible/);
  const pending = fakeGoogle({ purchaseState: 2, acknowledgementState: 0 });
  await assert.rejects(verifyGooglePurchase({ productId: "offer_emo_02", purchaseToken: "tok4" }, env, pending.fetchImpl), /Paiement non finalisé/);
  assert.ok(!pending.calls.some((c) => c.includes(":acknowledge")));
});
