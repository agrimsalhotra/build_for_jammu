import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const envPath = path.join(rootDir, ".env");
if (existsSync(envPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(envPath);
}

const databaseUrl =
  process.env.DATABASE_URL ??
  "postgresql://jammu:jammu_dev@localhost:5432/jammu_transit";

const require = createRequire(import.meta.url);
const pgPath = require.resolve("pg", { paths: [path.join(rootDir, "services/ledger")] });
const { Client } = require(pgPath);

async function ensureSchemas() {
  const initSqlPath = path.join(rootDir, "infra/postgres/init.sql");
  const sql = readFileSync(initSqlPath, "utf8");
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query(sql);
    console.log("Ensured PostgreSQL schemas: ticketing, telemetry, ledger, ops");
  } finally {
    await client.end();
  }
}

async function main() {
  await ensureSchemas();
  const services = ["ledger", "ticketing", "telemetry", "ops"];
  for (const svc of services) {
    console.log(`\n>>> Migrating @jammu/${svc}...`);
    execSync(`pnpm --filter @jammu/${svc} exec drizzle-kit push --force`, {
      cwd: rootDir,
      stdio: "inherit",
      env: { ...process.env, DATABASE_URL: databaseUrl },
    });
  }
  console.log("\nAll 4 service schemas migrated successfully.");
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
