import Page from "./Page";
import { AiTag, Button, Estimate, LoadLegend, Panel, SourceTag } from "../components/ui";
import { SOURCES, type SourceKind } from "../lib/sources";

// Design-system preview (not linked in navigation). Values here are SAMPLES for showing the
// components, clearly marked, never presented as real data.
export default function Design() {
  return (
    <Page title="Design system" lead="Sample values for previewing components. Not real data." wide>
      <div className="grid gap-6 md:grid-cols-2">
        <Panel>
          <h2 className="font-semibold mb-4">Estimate (sample)</h2>
          <div className="flex flex-col gap-6">
            <Estimate label="Echo time (RT60)" value={1.1} low={0.8} high={1.5} unit="s" min={0} max={2.5} digits={1} source="simulated" target={{ value: 0.6, label: "classroom target 0.6 s" }} />
            <Estimate label="Noise during passing period" value={74} low={69} high={79} unit="dBA" min={40} max={95} source="literature" />
          </div>
        </Panel>
        <Panel>
          <h2 className="font-semibold mb-4">Source tags</h2>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(SOURCES) as SourceKind[]).map((k) => <SourceTag key={k} kind={k} />)}
            <AiTag />
          </div>
          <h2 className="font-semibold mt-6 mb-3">Sensory load scale</h2>
          <LoadLegend />
          <h2 className="font-semibold mt-6 mb-3">Buttons</h2>
          <div className="flex flex-wrap gap-3">
            <Button>Find a calm route</Button>
            <Button variant="quiet">Swap</Button>
          </div>
        </Panel>
        <Panel className="md:col-span-2">
          <h2 className="font-semibold mb-3">Type</h2>
          <p className="font-display text-4xl leading-tight">Where fixes could help most</p>
          <p className="mt-3 max-w-prose">Body text is Atkinson Hyperlegible Next, designed by the Braille Institute so similar letters (I, l, 1) are easy to tell apart.</p>
          <p className="mt-2 font-mono">0.6 s · 74 dBA · 80% range</p>
        </Panel>
      </div>
    </Page>
  );
}
