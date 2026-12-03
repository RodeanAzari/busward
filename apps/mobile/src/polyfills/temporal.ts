import { install } from 'temporal-polyfill/shim';

// Temporal on the phone (OPEN_QUESTIONS Q27). Time-zone and calendar code goes through the
// shared wrapper (packages/shared/src/time.ts), which uses the global Temporal (CLAUDE.md §8).
// Node has it; Hermes may not. `install` adds the polyfill only when `globalThis.Temporal` is
// absent, so a runtime with native Temporal keeps it. When it does install, it also wraps
// `Intl.DateTimeFormat` (to format Temporal values) and adds `Date.prototype.toTemporalInstant`.
install();
