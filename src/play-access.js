// Access entitlements are independent of competitive rating and match outcomes.
export const FREE_DAILY_GAMES = 5;
export const PLAY_PACKS = Object.freeze([
  { id: "play-10", games: 10, priceCents: 99 },
  { id: "play-30", games: 30, priceCents: 199 },
  { id: "play-100", games: 100, priceCents: 499 },
  { id: "play-250", games: 250, priceCents: 999 },
]);
export function consumeAccess(state, { day, unlimited = false }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw Error("Invalid day");
  const paid = state.paid ?? 0;
  const used = state.day === day ? state.used ?? 0 : 0;
  if (![paid, used].every(n => Number.isSafeInteger(n) && n >= 0)) throw Error("Invalid access balance");
  if (unlimited) return { day, used, paid };
  if (used < FREE_DAILY_GAMES) return { day, used: used + 1, paid };
  if (paid > 0) return { day, used, paid: paid - 1 };
  throw Error("No play access remaining");
}
// Paid grants must be called only after server-side store verification and transaction deduplication.
// Never grant paid access as a match reward.
