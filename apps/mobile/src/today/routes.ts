// Routes of the daily screens (src/app/trip/[id].tsx, src/app/missed/[id].tsx).
export const tripRoute = (planId: string) => `/trip/${encodeURIComponent(planId)}`;
export const missedRoute = (planId: string) => `/missed/${encodeURIComponent(planId)}`;
export const todayRoute = '/today';
