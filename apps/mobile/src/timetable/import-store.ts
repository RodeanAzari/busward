import { createStore } from 'zustand/vanilla';
import type { TimetableResult } from './draft-my-schedule';

export type ReadPage = Extract<TimetableResult, { ok: true }>;

interface ImportState {
  /** The classes read from the picked page, until the preview takes them. Never the file. */
  page: ReadPage | null;
  setPage: (page: ReadPage | null) => void;
}

/** Hands the parsed page from the upload screen to the preview. In memory only. */
export const importStore = createStore<ImportState>()((set) => ({
  page: null,
  setPage: (page) => {
    set({ page });
  },
}));
