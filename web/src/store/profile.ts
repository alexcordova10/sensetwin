import { create } from "zustand";
import { get, set } from "idb-keyval";
import { markDirty } from "../lib/syncmark";
import type { Weights } from "../lib/twin/model";

/*
  The user's sensory profile: how much noise, echo and crowding bother them (0-1 each), plus flags and the
  sentence they confirmed. Stored ONLY in this browser. Every score on the site is weighted by it.
*/
export type Profile = { weights: Weights; flags: string[]; description: string; confirm: string; source: "default" | "manual" | "ai" };
export const DEFAULT_PROFILE: Profile = { weights: { noise: 1, echo: 1, crowding: 1 }, flags: [], description: "", confirm: "", source: "default" };

type State = { profile: Profile; loaded: boolean; setProfile: (p: Profile) => Promise<void>; load: () => Promise<void> };

export const useProfile = create<State>((setState) => ({
  profile: DEFAULT_PROFILE,
  loaded: false,
  setProfile: (p) => {
    setState({ profile: p });
    markDirty();
    return set("profile", p)
      .then(() => import("./account").then((m) => m.personalDataChanged()))
      .catch(() => undefined);
  },
  load: async () => {
    try {
      const p = await get<Profile>("profile");
      setState({ profile: p ?? DEFAULT_PROFILE, loaded: true });
    } catch {
      setState({ loaded: true });
    }
  },
}));
useProfile.getState().load();
