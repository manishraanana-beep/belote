// Classement compétitif indépendant du portefeuille : aucun point engagé ou acheté.
export const DIVISIONS = Object.freeze([
  Object.freeze({ id: "paris", name: "Paris", min: 200, win: 100, loss: 50 }),
  Object.freeze({ id: "cannes", name: "Cannes", min: 500, win: 200, loss: 100 }),
  Object.freeze({ id: "monaco", name: "Monaco", min: 1500, win: 300, loss: 150 }),
  Object.freeze({ id: "dubai", name: "Dubaï", min: 3500, win: 500, loss: 250 }),
  Object.freeze({ id: "vegas", name: "Las Vegas", min: 7000, win: 1000, loss: 500 }),
]);
export function divisionFor(points = 0) {
  if (!Number.isSafeInteger(points) || points < 0) throw new Error("Classement invalide");
  return [...DIVISIONS].reverse().find(d => points >= d.min);
}
export function rankedResult(points, divisionId, won) {
  const current = divisionFor(points);
  const division = DIVISIONS.find(d => d.id === divisionId);
  if (!division || !current || division.min > current.min || typeof won !== "boolean") throw new Error("Partie classée invalide");
  const next = Math.max(0, points + (won ? division.win : -division.loss));
  if (!Number.isSafeInteger(next)) throw new Error("Classement invalide");
  return { points: next, delta: next - points, division: divisionFor(next)?.id ?? null };
}

// Initialisation unique du classement, sans crédit de portefeuille.
export const INITIAL_RATING = 200;
// Division de qualification gratuite : toujours accessible sous le seuil de Paris.
export function qualificationResult(points, won) {
  divisionFor(points);
  if (points >= INITIAL_RATING || typeof won !== "boolean") throw new Error("Qualification invalide");
  const next = won ? Math.min(INITIAL_RATING, points + 50) : points;
  return { points: next, delta: next - points, division: divisionFor(next)?.id ?? null };
}
