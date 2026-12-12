"""Room acoustics: the same math as web/src/lib/physics.ts (they are cross-tested to agree within 1%).

Plain-language summary for judges:
  - Echo (reverberation time, RT60) is how long a sound takes to fade by 60 dB.
  - Sabine's formula: RT60 = 0.161 * V / A, where V is the room volume (m^3) and A is the total
    "absorption" (m^2 sabins): each surface's area times how much sound it soaks up (its absorption
    coefficient, 0 = reflects everything, 1 = absorbs everything), plus the people in the room.
  - Eyring's formula is a correction for rooms that absorb a lot: RT60 = 0.161 * V / (-S * ln(1 - a_avg)).
    We use it when the average absorption is above 0.2, where Sabine overestimates.
  - Occupied noise: start from the published typical level for the room type and time of day, then add
    10*log10(RT/RT_ref) (a more echoey room is louder for the same activity), limited to +/-6 dB.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

SABINE = 0.161          # s/m (metric Sabine constant, ~ 24 ln(10) / speed of sound at 20 C)
EYRING_THRESHOLD = 0.2  # average absorption above which we switch to Eyring


@dataclass
class Surfaces:
    floor: float
    ceiling: float
    walls: float

    @property
    def total(self) -> float:
        return self.floor + self.ceiling + self.walls


def shoebox_surfaces(floor_m2: float, height_m: float, perimeter_m: float | None = None, aspect: float = 1.3) -> Surfaces:
    """Surface areas of a room. Uses the real perimeter when the floor plan gives one,
    otherwise assumes a rectangle with length/width = aspect."""
    if perimeter_m is None:
        width = math.sqrt(floor_m2 / aspect)
        perimeter_m = 2 * (width + aspect * width)
    return Surfaces(floor=floor_m2, ceiling=floor_m2, walls=perimeter_m * height_m)


def absorption(s: Surfaces, a_floor: float, a_ceiling: float, a_walls: float, people: float = 0.0, a_person: float = 0.0,
               extra_m2_sabins: float = 0.0) -> float:
    """Total absorption A (m^2 sabins). extra_m2_sabins = added treatments (e.g. acoustic panels)."""
    return s.floor * a_floor + s.ceiling * a_ceiling + s.walls * a_walls + people * a_person + extra_m2_sabins


def rt60(volume_m3: float, surfaces: Surfaces, A: float) -> float:
    """Reverberation time in seconds: Sabine, or Eyring for absorptive rooms."""
    S = surfaces.total
    a_avg = min(A / S, 0.99)
    if a_avg > EYRING_THRESHOLD:
        return SABINE * volume_m3 / (-S * math.log(1 - a_avg))
    return SABINE * volume_m3 / A


def rt60_sabine(volume_m3: float, A: float) -> float:
    return SABINE * volume_m3 / A


def rt60_eyring(volume_m3: float, S: float, A: float) -> float:
    return SABINE * volume_m3 / (-S * math.log(1 - min(A / S, 0.99)))


def occupied_level(base_db: float, rt: float, rt_ref: float, clamp_db: float = 6.0) -> float:
    """Typical occupied noise for the room type, adjusted for how echoey this room is."""
    adj = 10 * math.log10(max(rt, 1e-3) / max(rt_ref, 1e-3))
    return base_db + max(-clamp_db, min(clamp_db, adj))


def door_leak(level_room_db: float, distance_m: float) -> float:
    """Sound leaking from a loud room into a hallway through its door, at a walking distance d along the hallway
    (same as the reference viewer): L_room - 6 - 20*log10(1 + d/6)."""
    return level_room_db - 6 - 20 * math.log10(1 + distance_m / 6)


def width_echo_factor(width_m: float, median_width_m: float) -> float:
    """Wide commons echo more than narrow halls: RT x clamp((w/median)^0.9, 0.6, 2.4)."""
    return max(0.6, min(2.4, (width_m / median_width_m) ** 0.9))
