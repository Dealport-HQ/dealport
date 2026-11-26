// Example 1: Size a market for free ($0.00), pull cited Records & website Markdown,
// and write ranked scores back into a Dealport Project/List ($0.00).
//
// Run: DP_API_KEY=dp_live_... node examples/01-size-and-score-market.mjs
// In your own project: import { Dealport } from "dealport";

import { Dealport } from "../src/index.mjs";

const dp = new Dealport();

// 1. Free market sizing ($0.00)
const filters = {
  state: "OH",
  naics: ["238220"], // Plumbing, Heating, and Air-Conditioning Contractors
  minEmployees: 15,
  maxEmployees: 150,
  independent: true,
};

const preview = await dp.previewCompanies(filters);
console.log(`Matching Ohio commercial HVAC firms: ${preview.matching_count}${preview.matching_count_more ? "+" : ""}`);
console.log(`Remaining balance: $${preview.remaining_balance_usd.toFixed(2)}`);

if (preview.matching_count === 0) {
  process.exit(0);
}

// 2. Pull the first 5 company Records ($0.01/record, $0.00 on 30-day repeat)
const { data: companies } = await dp.searchCompanies({ ...filters, limit: 5 });

// 3. Read clean website Markdown for companies with domains ($0.00 cached / $0.01 live)
const domains = companies.map((c) => c.website).filter(Boolean);
const pagesByDomain = new Map();
if (domains.length > 0) {
  const pagesRes = await dp.fetchPages({ domains, paths: ["/", "/about", "/services"] });
  for (const item of pagesRes.data.items) {
    if (item.domain) pagesByDomain.set(item.domain, item);
  }
}

// 4. Persist 0-100 rubric scores & rationales into a living Dealport Project ($0.00)
const annotations = companies.map((company) => {
  const tenureBonus = company.foundedYear && company.foundedYear <= 2000 ? 20 : 5;
  const scaleBonus = (company.employees.value ?? company.employees.high ?? 0) >= 25 ? 20 : 10;
  const score = Math.min(100, 55 + tenureBonus + scaleBonus);
  const verdict = score >= 85 ? "priority" : score >= 70 ? "qualified" : "watch";
  return {
    companyId: company.id,
    score,
    verdict,
    rationale: `${company.city ?? "OH"} contractor · founded ${company.foundedYear ?? "unfiled"} · ${company.sources} cited sources`,
    customFields: {
      founded_year: company.foundedYear ?? null,
      has_website: Boolean(company.website && pagesByDomain.has(company.website)),
    },
  };
});

const saved = await dp.annotateCompanies({
  projectName: "Ohio Commercial HVAC Targets",
  agentLabel: "market-scorer-example",
  items: annotations,
});

console.log(`Saved ${annotations.length} scored companies to Project ($0.00):`, saved.data.board_url ?? "done");
