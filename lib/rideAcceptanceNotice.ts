/**
 * Tracks which accepted rides have already shown the mutual-accept alert so the
 * customer/offer-chat screens (and driver offer screens) do not double-alert
 * when both are mounted or when navigating back after a remote acceptance.
 */
const announced = new Set<string>();

export function claimRideAcceptanceAnnouncement(rideId: string | null | undefined): boolean {
  if (!rideId || announced.has(rideId)) return false;
  announced.add(rideId);
  return true;
}

export function resetRideAcceptanceAnnouncement(rideId?: string | null): void {
  if (rideId) {
    announced.delete(rideId);
    return;
  }
  announced.clear();
}
