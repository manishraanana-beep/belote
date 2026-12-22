// Membership never affects ranking, city eligibility or match access.
export const MEMBERSHIPS = Object.freeze({
  free: Object.freeze({ id:"free", priceCents:0, unlimitedPlay:true, ads:true, privateCustomization:false, premiumCosmetics:false, advancedStats:false, coach:false }),
  prestige: Object.freeze({ id:"prestige", priceCents:499, unlimitedPlay:true, ads:false, privateCustomization:true, premiumCosmetics:true, advancedStats:true, coach:false }),
  royal: Object.freeze({ id:"royal", priceCents:999, unlimitedPlay:true, ads:false, privateCustomization:true, premiumCosmetics:true, advancedStats:true, coach:true }),
});
export function membershipBenefits(membership, now = Date.now()) {
  const tier = membership?.until > now ? membership.tier : "free";
  return Object.hasOwn(MEMBERSHIPS,tier) ? MEMBERSHIPS[tier] : MEMBERSHIPS.free;
}
// Membership entitlement must be granted by verified store transactions, never client input.
