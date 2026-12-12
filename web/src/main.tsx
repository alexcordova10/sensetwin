import React from "react";
import { createRoot } from "react-dom/client";

// Step 0 placeholder: proves the build + deploy pipeline works. Replaced in Step 1.
function Placeholder() {
  return (
    <main style={{ fontFamily: "system-ui, sans-serif", maxWidth: 640, margin: "15vh auto", padding: 16, fontSize: 18, lineHeight: 1.6 }}>
      <h1>SenseTwin</h1>
      <p>Estimating how overwhelming school buildings are for sensory-sensitive students, and where fixes could help most.</p>
      <p><em>Under construction. Estimates, not measurements.</em></p>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<React.StrictMode><Placeholder /></React.StrictMode>);
