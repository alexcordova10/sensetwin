import { describe, expect, it } from "vitest";
import { alignFloors, roomEnding } from "../../../web/src/lib/twin/align";

// Floor 2 is the same building scanned 50 px further right and 20 px lower (1 px = 0.5 m).
const room = (name: string, cx: number, cy: number) => ({ name, cx, cy });
const f1 = { id: "1", mpp: 0.5, rooms: [room("Room 101", 100, 100), room("Room 102", 200, 100), room("Room 103", 300, 160), room("Gym", 400, 300)] };
const shifted = (dx: number, dy: number, names: string[]) => ({ id: "2", mpp: 0.5, rooms: f1.rooms.map((r, i) => room(names[i], r.cx + dx, r.cy + dy)) });
// where a plan point lands on screen
const at = (a: { ox: number; oz: number }, mpp: number, x: number, y: number) => [x * mpp - a.ox, y * mpp - a.oz];

describe("lining up floors", () => {
  it("reads room-number endings, ignoring #ids", () => {
    expect(roomEnding("Room 214")).toBe("14");
    expect(roomEnding("B-101")).toBe("01");
    expect(roomEnding("Classroom (#10)")).toBeNull();
    expect(roomEnding("Gym")).toBeNull();
  });
  it("puts 201 right above 101 using room numbers", () => {
    const f2 = shifted(50, 20, ["Room 201", "Room 202", "Room 203", "Cafeteria"]);
    const [a1, a2] = alignFloors([f1, f2]);
    expect(a2.method).toBe("rooms");
    expect(at(a2, 0.5, 150, 120)).toEqual(at(a1, 0.5, 100, 100).map((v) => expect.closeTo(v, 6)));
  });
  it("one mismatched room can't drag the floor sideways", () => {
    const f2 = shifted(50, 20, ["Room 201", "Room 202", "Room 203", "Cafeteria"]);
    f2.rooms[2] = room("Room 203", 900, 900); // 203 is somewhere else entirely
    const [a1, a2] = alignFloors([f1, f2]);
    expect(at(a2, 0.5, 150, 120)[0]).toBeCloseTo(at(a1, 0.5, 100, 100)[0], 6);
  });
  it("stairs win over room numbers", () => {
    const g1 = { ...f1, connectors: [{ name: "Main stair", kind: "stairs", x: 10, y: 10 }] };
    const g2 = { ...shifted(50, 20, ["Room 201", "Room 202", "Room 203", "Cafeteria"]), connectors: [{ name: "main stair", kind: "stairs", x: 70, y: 30 }] };
    const [a1, a2] = alignFloors([g1, g2]);
    expect(a2.method).toBe("stairs");
    expect(at(a2, 0.5, 70, 30)[0]).toBeCloseTo(at(a1, 0.5, 10, 10)[0], 6);
    expect(at(a2, 0.5, 70, 30)[1]).toBeCloseTo(at(a1, 0.5, 10, 10)[1], 6);
  });
  it("falls back to outline centres", () => {
    const f2 = shifted(50, 20, ["Office", "Library", "Lab", "Cafeteria"]);
    expect(alignFloors([f1, f2])[1].method).toBe("outline");
  });
  it("a placement set by hand always wins, and floors matched to it inherit its turn", () => {
    const g1 = { ...f1, place: { ox: 7, oz: 3, rot: 90 }, connectors: [{ name: "S", kind: "stairs", x: 10, y: 10 }] };
    const g2 = { ...shifted(50, 20, ["Room 201", "Room 202", "Room 203", "Cafeteria"]), connectors: [{ name: "S", kind: "stairs", x: 70, y: 30 }] };
    const [a1, a2] = alignFloors([g1, g2]);
    expect(a1).toMatchObject({ ox: 7, oz: 3, rot: 90, method: "manual" });
    expect(a2.method).toBe("stairs");
    expect(a2.rot).toBe(90);
    expect(at(a2, 0.5, 70, 30)[0]).toBeCloseTo(at(a1, 0.5, 10, 10)[0], 6);
    const [, b2] = alignFloors([g1, { ...g2, place: { ox: 1, oz: 2, rot: 0 } }]);
    expect(b2.method).toBe("manual");
  });
});
