import { EmptyState, LoadLegend, Panel } from "../components/ui";

// Home = the national map. The map itself arrives in Step 3; until then the layout is real
// and the empty state says honestly what's coming.
export default function Home() {
  return (
    <div className="mx-auto max-w-7xl px-4 md:px-6 py-6 md:py-10 grid gap-6 md:grid-cols-[22rem_1fr]">
      <div className="flex flex-col gap-6">
        <div>
          <h1 className="font-display text-[2rem] md:text-[2.5rem] leading-tight">How loud, echoey and crowded is a school?</h1>
          <p className="mt-3 text-muted text-lg">
            Every U.S. public school gets a building-level Sensory Index, estimated from public records (enrollment,
            building size, nearby traffic and aircraft noise) and published research, with an honest range.
            For room-by-room detail and calm routes, upload your own school's floor plan. It stays on your device.
          </p>
        </div>
        <label className="flex flex-col gap-1.5">
          <span className="font-semibold">Find a school</span>
          <input
            type="search"
            disabled
            placeholder="School name, city or ZIP"
            className="min-h-12 px-4 rounded-[var(--radius)] border border-line bg-surface placeholder:text-muted disabled:opacity-70"
          />
          <span className="text-sm text-muted">Search turns on when school data is loaded.</span>
        </label>
        <Panel>
          <h2 className="font-semibold mb-3">Reading the map</h2>
          <LoadLegend />
          <p className="mt-3 text-sm text-muted">Darker means more sensory load expected. Colors change in lightness, so they work for colorblind readers too.</p>
        </Panel>
      </div>
      <div className="min-h-[28rem] md:min-h-[36rem] rounded-[var(--radius)] border border-line bg-sunk grid place-items-center px-6">
        <EmptyState title="The school map is coming soon">
          Each school will get one overall estimate built from public data. No floor plans are needed for the map;
          those are only for your own building, in My building.
        </EmptyState>
      </div>
    </div>
  );
}
