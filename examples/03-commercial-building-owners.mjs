// Example 3: Search commercial & multifamily buildings with maturing loans ($0.01/record)
// and open the full cited building Record (deed owner, mortgage holder, distress signals).
//
// Run: DP_API_KEY=dp_live_... node examples/03-commercial-building-owners.mjs
// In your own project: import { Dealport } from "dealport";

import { Dealport } from "../src/index.mjs";

const dp = new Dealport();

// 1. Search Brooklyn buildings with 20+ residential units and bank loans maturing by 2027
const { data: buildings } = await dp.searchBuildings({
  borough: "BK",
  minUnits: 20,
  loanHolder: "bank",
  loanDueBy: 2027,
  limit: 5,
});

console.log(`Found ${buildings.length} Brooklyn multifamily buildings with bank loans due by 2027:`);

for (const b of buildings) {
  console.log(
    `  - BBL ${b.bbl} · ${b.address} · ${b.residential_units ?? 0} units` +
      ` · Owner of record: ${b.owner_of_record ?? "-"}` +
      ` · Est. due: ${b.loan?.estimated_due_year ?? "-"}`,
  );
}

// 2. Open the full cited Record for the top building ($0.01; $0.00 on 30-day repeat)
if (buildings[0]) {
  const recordRes = await dp.getRecord(buildings[0].bbl);
  const rec = recordRes.data;
  console.log(`\nOpened Record: ${rec.name} (${rec.id})`);
  console.log(`Principals linked:`, rec.people.map((p) => `${p.name}${p.role ? ` (${p.role})` : ""}`).join(", ") || "None");
  console.log(`Primary sources (${rec.sources.length}):`, rec.sources.map((s) => s.name).join(", "));
  console.log(`Record URL: ${recordRes.record_url}`);
}
