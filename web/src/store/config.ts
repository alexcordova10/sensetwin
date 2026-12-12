import { create } from "zustand";
import { getPublicConfig, type PublicConfig } from "../lib/api";

// Site-wide config from /api/public-config (which AI features are on, demo mode, banner).
type ConfigState = { config: PublicConfig | null; load: () => Promise<void> };

export const useConfig = create<ConfigState>((set) => ({
  config: null,
  load: async () => set({ config: await getPublicConfig() }),
}));

useConfig.getState().load();
