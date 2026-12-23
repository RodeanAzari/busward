import Constants from 'expo-constants';
import { z } from 'zod';

// Runtime config, set at build time by app.config.ts (`extra`). Parsed, not cast (§8).
const extraSchema = z.object({
  apiBaseUrl: z.url({ protocol: /^https$/ }).optional(),
  sentryDsn: z.url({ protocol: /^https$/ }).optional(),
});

export const appConfig = extraSchema.parse(Constants.expoConfig?.extra);
