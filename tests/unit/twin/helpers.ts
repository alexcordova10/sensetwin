import type { buildTwin } from "../../../web/src/lib/floorplan/pipeline";
import type { TwinData } from "../../../web/src/lib/twin/model";

// Network (from the floor plan pipeline) -> the inputs the twin model needs.
export function twinData(net: ReturnType<typeof buildTwin>["network"]): TwinData {
  return { grid: net.grid, disp: net.disp, width: net.width, w: net.w, h: net.h, f: net.f, scale: net.scale, rooms: net.rooms };
}
