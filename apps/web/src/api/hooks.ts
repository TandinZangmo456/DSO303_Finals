import { useQuery } from "@tanstack/react-query";
import { api } from "./client";
import type { Category, PickupLocation } from "./types";

// Reference data changes rarely; cache it for 10 minutes.

export function useCategories() {
  return useQuery({
    queryKey: ["categories"],
    queryFn: () => api.get<{ categories: Category[] }>("/api/categories").then((r) => r.categories),
    staleTime: 600_000,
  });
}

export function usePickupLocations() {
  return useQuery({
    queryKey: ["pickup-locations"],
    queryFn: () => api.get<{ pickupLocations: PickupLocation[] }>("/api/pickup-locations").then((r) => r.pickupLocations),
    staleTime: 600_000,
  });
}
