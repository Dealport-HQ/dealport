// Example 2: Match a CSV of target companies ($0.00), check workspace blocklist exclusions ($0.00),
// and resolve verified human principals ($0.15 per verified phone/email hit; $0.00 on miss or 30-day repeat).
//
// Run: DP_API_KEY=dp_live_... node examples/02-match-csv-and-find-owners.mjs
// In your own project: import { Dealport, DealportError } from "dealport";

import { Dealport, DealportError } from "../src/index.mjs";

const dp = new Dealport();

const sampleCsv = [
  "company_name,domain,city,state",
  "Buckeye Mechanical Contracting,buckeyemechanical.example,Columbus,OH",
  "Midwest Precision Tooling,midwestprecision.example,Cleveland,OH",
].join("\n");

// 1. Match CSV rows against 28M+ US private companies ($0.00)
const matchRes = await dp.matchCompanies({
  csv: sampleCsv,
  projectName: "Territory CSV Import",
});

console.log(
  `Matched ${matchRes.data.matched_count}/${matchRes.data.total_input} rows ($${matchRes.cost_usd.toFixed(2)})`,
);

// 2. Check workspace blocklist (NDA, portfolio, CRM, passed deals) before unlocking owners ($0.00)
const blocklistRes = await dp.blocklist.list();
const blockedDomains = new Set(
  (blocklistRes.data.entries ?? [])
    .map((entry) => String(entry.domain ?? "").toLowerCase())
    .filter(Boolean),
);

// 3. Resolve verified human principals for non-blocked matches ($0.15 hit / $0.00 miss)
for (const row of matchRes.data.results) {
  if (!row.matched || !row.company_id) continue;
  if (row.domain && blockedDomains.has(row.domain.toLowerCase())) {
    console.log(`Skipping ${row.company_name} (${row.domain}): on workspace blocklist`);
    continue;
  }

  try {
    const owner = await dp.findOwner(row.company_id);
    console.log(
      `${row.company_name}: ${owner.person?.name ?? "No verified human principal"}` +
        ` · phone=${owner.phone ?? "-"} · email=${owner.email ?? "-"}` +
        ` · cost=$${owner.cost_usd.toFixed(2)}`,
    );
  } catch (err) {
    if (err instanceof DealportError && err.isInsufficientBalance) {
      console.error(`Balance or spend cap reached (${err.message}). Top up at https://app.dealport.com`);
      process.exit(2);
    }
    throw err;
  }
}
