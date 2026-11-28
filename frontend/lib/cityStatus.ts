import type { CityServiceStatus } from "./api/types";

/** Devices of the verified services on the city platform: the one number the header and the public hero share. */
export function sensorsInUse(services: CityServiceStatus[]): number {
  return services.reduce((sum, service) => sum + service.total, 0);
}
