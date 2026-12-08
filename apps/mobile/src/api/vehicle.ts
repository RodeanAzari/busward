import { PlanVehicleResponse } from '@bustle/shared';
import type { ApiClient, CallOptions } from './client';
import { expectJson, segment } from './http';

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
