/**
 * Dealport as a DeepSeek Harness (dsh) plugin.
 *
 * Registers one `ctx.skills` provider publishing `dsh/skills/dealport/SKILL.md`.
 * The MCP connector lives as a separate row in `dsh/cordis.patch.yml`, disabled
 * until `DP_API_KEY` is set in the environment.
 *
 * Load-bearing constraints:
 * 1. Plain ESM with zero build step (`dsh plugin add github:...` fetches source
 *    directly without running `prepare` build scripts).
 * 2. Zero host-framework runtime dependencies so an out-of-tree install never
 *    duplicates or drifts from the host's in-box packages.
 */

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const PROVIDER_NAME = "dealport";
const SKILL_NAME = "dealport";
const BUNDLED_SKILL_RANK = 600;

const SKILL_DIR_URL = new URL("./skills/dealport/", import.meta.url);
const SKILL_BODY_URL = new URL("SKILL.md", SKILL_DIR_URL);
const RESOURCE_BASE = { kind: "directory", path: fileURLToPath(SKILL_DIR_URL) };
const INVOCATION = { modelInvocable: true, userInvocable: true };

/**
 * Extract the scalar `description` line from SKILL.md YAML frontmatter.
 *
 * @param {string} body
 * @returns {string | undefined}
 */
function readDescription(body) {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(body);
  if (!frontmatter) return undefined;
  const line = /^description:[ \t]*(.+)$/m.exec(frontmatter[1]);
  if (!line) return undefined;
  const raw = line[1].trim();
  if (raw.startsWith('"') && raw.endsWith('"') && raw.length > 1) {
    return raw.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
  if (raw.startsWith("'") && raw.endsWith("'") && raw.length > 1) {
    return raw.slice(1, -1).replace(/''/g, "'");
  }
  return raw;
}

/**
 * Load the packaged Dealport skill content and description.
 *
 * @param {AbortSignal | undefined} signal
 * @returns {Promise<{ description: string, content: string } | undefined>}
 */
async function loadSkill(signal) {
  const content = await readFile(SKILL_BODY_URL, { encoding: "utf8", signal });
  const description = readDescription(content);
  if (description === undefined) return undefined;
  return { description, content };
}

const provider = {
  name: PROVIDER_NAME,
  async list(options = {}) {
    const skill = await loadSkill(options.signal);
    if (skill === undefined) return [];
    return [
      {
        name: SKILL_NAME,
        description: skill.description,
        invocation: INVOCATION,
        provider: PROVIDER_NAME,
        source: "bundled",
        resourceBase: RESOURCE_BASE,
        rank: BUNDLED_SKILL_RANK,
        locator: SKILL_BODY_URL,
      },
    ];
  },
  async get(_candidate, options = {}) {
    const skill = await loadSkill(options.signal);
    if (skill === undefined) return undefined;
    return {
      name: SKILL_NAME,
      description: skill.description,
      invocation: INVOCATION,
      provider: PROVIDER_NAME,
      source: "bundled",
      resourceBase: RESOURCE_BASE,
      content: skill.content,
    };
  },
};

export const name = "dealport-skill";
export const inject = ["skills"];

export function apply(ctx) {
  ctx.skills.registerProvider(() => provider);
}
