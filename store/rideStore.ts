import { create } from 'zustand';
export type Ride = { id: string; status: string; customer_id: string; driver_id: string | null; pickup_lat: number; pickup_lng: number; pickup_address: string | null; drop_lat: number; drop_lng: number; drop_address: string | null; distance_km: number | null; fare: number | null; created_at: string };
type State = { activeRide: Ride | null; setActiveRide: (ride: Ride | null) => void };
export const useRideStore = create<State>((set) => ({ activeRide: null, setActiveRide: activeRide => set({ activeRide }) }));
