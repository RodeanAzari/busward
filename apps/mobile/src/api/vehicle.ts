import { PlanVehicleResponse, TripVehicleRequest, TripVehicleResponse } from '@busward/shared';
import type { ApiClient, CallOptions } from './client';
import { expectJson, parseBody, segment } from './http';

// GET /v1/plans/:id/vehicle (Phase 2 map, P2-8): the student's bus for the Map tab. The plan id
// goes in the path; nothing about the student goes in a query string (§7.2).

type Api = Pick<ApiClient, 'request'>;

export async function getPlanVehicle(
  client: Api,
  planId: string,
  o?: CallOptions,
): Promise<PlanVehicleResponse> {
  const path = `/v1/plans/${segment(planId)}/vehicle`;
  return expectJson(await client.request({ method: 'GET', path, ...o }), PlanVehicleResponse);
}

/**
 * POST /v1/trips/vehicle (founder decision 2026-12-09): the route and live bus for a bus the
 * phone shows but the server has no single planned bus for (the next bus home, the bus to a
 * later class). The bus is named in the body by public LTC ids; never the phone's position.
 */
export async function getTripVehicle(
  client: Api,
  body: TripVehicleRequest,
  o?: CallOptions,
): Promise<TripVehicleResponse> {
  const parsed = parseBody(TripVehicleRequest, body);
  return expectJson(
    await client.request({ method: 'POST', path: '/v1/trips/vehicle', body: parsed, ...o }),
    TripVehicleResponse,
  );
}
