// Loading the national school data produced by pipeline/06_export_web.py (static files under /data).

export const LEVELS: Record<string, string> = { E: "Elementary", M: "Middle", H: "High", P: "Pre-K", O: "Other" };

// NCES school ids start with the state's 2-digit FIPS code; the first 7 digits are the district (LEA) id.
const FIPS: Record<string, string> = {
  "01": "AL", "02": "AK", "04": "AZ", "05": "AR", "06": "CA", "08": "CO", "09": "CT", "10": "DE", "11": "DC", "12": "FL",
  "13": "GA", "15": "HI", "16": "ID", "17": "IL", "18": "IN", "19": "IA", "20": "KS", "21": "KY", "22": "LA", "23": "ME",
  "24": "MD", "25": "MA", "26": "MI", "27": "MN", "28": "MS", "29": "MO", "30": "MT", "31": "NE", "32": "NV", "33": "NH",
  "34": "NJ", "35": "NM", "36": "NY", "37": "NC", "38": "ND", "39": "OH", "40": "OK", "41": "OR", "42": "PA", "44": "RI",
  "45": "SC", "46": "SD", "47": "TN", "48": "TX", "49": "UT", "50": "VT", "51": "VA", "53": "WA", "54": "WV", "55": "WI", "56": "WY",
};
export const STATE_NAMES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware",
  DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa",
  KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota",
  MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey",
  NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon",
  PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};

export const stateOf = (id: string) => FIPS[id.slice(0, 2)];

// One row of the per-state search index.
export type SearchRow = {
  id: string; name: string; city: string; district: string; level: string; enrollment: number;
  lat: number; lon: number; score: [number, number, number]; pending: boolean;
  parts: { outside_noise: number; crowding: number; school_size: number };
};

const searchCache = new Map<string, Promise<SearchRow[]>>();
export function loadSearch(st: string): Promise<SearchRow[]> {
  if (!searchCache.has(st)) {
    searchCache.set(
      st,
      fetch(`/data/search/${st}.json`)
        .then((r) => (r.ok ? r.json() : []))
        .then((rows: unknown[][]) =>
          rows.map((r) => ({
            id: r[0] as string, name: r[1] as string, city: r[2] as string, district: r[3] as string, level: r[4] as string,
            enrollment: r[5] as number, lat: r[6] as number, lon: r[7] as number,
            score: [r[8], r[9], r[10]] as [number, number, number], pending: r[11] === 1,
            parts: { outside_noise: (r[12] as number) ?? 0, crowding: (r[13] as number) ?? 0, school_size: (r[14] as number) ?? 0 },
          })),
        ),
    );
  }
  return searchCache.get(st)!;
}

// Simple, forgiving search: every word must appear in the name, city or district.
export function searchSchools(rows: SearchRow[], query: string, limit = 8): SearchRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const hits = rows.filter((r) => {
    const hay = `${r.name} ${r.city} ${r.district}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  // Names that start with the query first, then bigger schools.
  hits.sort((a, b) => Number(b.name.toLowerCase().startsWith(words[0])) - Number(a.name.toLowerCase().startsWith(words[0])) || b.enrollment - a.enrollment);
  return hits.slice(0, limit);
}

export type Triple = [number, number, number]; // [10th percentile, median, 90th percentile]

export type SchoolDetail = {
  id: string; name: string; district: string; city: string; county: string; state: string; zip: string;
  level: string; grades: [string, string]; enrollment: number; student_teacher_ratio: number | null; locale: string;
  lat: number; lon: number;
  building: { found: boolean; main_m2?: number; all_m2?: number; n_buildings?: number; height_m?: number | null; floors?: number | null; main_class?: string | null } | null;
  footprint: GeoJSON.Geometry | null;
  score: Triple;
  components: Record<"outside_noise" | "crowding" | "school_size", Triple>;
  drivers: Record<"outside_noise" | "crowding" | "school_size", number>;
  inputs: { outside_noise_db: Triple; indoor_from_outside_db: Triple; m2_per_student: Triple; enrollment: number };
  sources: Record<"outside_noise" | "crowding" | "school_size", "public data" | "assumption">;
  flags: string[];
  pending: boolean;
  top_share: number;
  fixes_help_most: boolean;
};

export async function loadSchool(id: string): Promise<SchoolDetail | null> {
  const st = stateOf(id);
  if (!st) return null;
  // Profiles are grouped by the first 5 digits of the id and gzip-compressed (see pipeline/06_export_web.py).
  const r = await fetch(`/data/detail/${st}/${id.slice(0, 5)}.json.gz`);
  if (!r.ok) return null;
  let bytes = new Uint8Array(await r.arrayBuffer());
  // Unpack in the browser, unless the server already did (gzip files start with the bytes 1f 8b).
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  const d = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, SchoolDetail>;
  return d[id] ?? null;
}

export type StatesSummary = {
  generated: string;
  sources: Record<string, string>;
  states: Record<string, { schools: number; processed: boolean; median: number; p10: number; p90: number; fixes_help_most: number }>;
};
export async function loadStates(): Promise<StatesSummary | null> {
  const r = await fetch("/data/states.json");
  return r.ok ? r.json() : null;
}

// Load-scale color for a 0-100 score (same 8 steps as the CSS tokens --load-0..7).
// matplotlib "plasma": deep blue-purple = calm -> bright yellow = overwhelming.
export const LOAD_COLORS = ["#0d0887", "#5302a3", "#8b0aa5", "#b83289", "#db5c68", "#f48849", "#febd2a", "#f0f921"];
export function loadColor(score: number) {
  return LOAD_COLORS[Math.max(0, Math.min(7, Math.floor(score / 12.5)))];
}
