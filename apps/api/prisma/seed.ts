/**
 * Seed: idempotent. Creates the owner account, school profile, brand kit, default posting and automation
 * rules, hashtags, festival campaigns and built-in AI providers (via bootstrap), then imports the researched
 * competitor list from prisma/data/competitors.json. Existing rows are never overwritten.
 */
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bootstrap } from "../src/bootstrap.js";
import { ensureAutomationRules } from "../src/jobs/automation.js";
import { prisma } from "../src/lib/db.js";

const here = path.dirname(fileURLToPath(import.meta.url));

interface SeedCompetitor {
  name: string;
  [k: string]: unknown;
}

async function main() {
  await bootstrap();
  await ensureAutomationRules();
  const file = path.join(here, "data", "competitors.json");
  if (existsSync(file)) {
    const list = JSON.parse(await readFile(file, "utf8")) as SeedCompetitor[];
    let created = 0;
    for (const c of list) {
      const exists = await prisma.competitor.findFirst({ where: { name: c.name } });
      if (exists) continue;
      await prisma.competitor.create({ data: c as never });
      created++;
    }
    console.log(`competitors: ${created} created, ${list.length - created} already present`);
  }
  console.log("seed complete");
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (err) => {
    console.error(err);
    await prisma.$disconnect();
    process.exit(1);
  });
