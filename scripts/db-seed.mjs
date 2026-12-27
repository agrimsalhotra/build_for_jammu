import { existsSync } from "node:fs";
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

const fixturesPath = path.join(rootDir, "packages/contracts/dist/fixtures/index.js");

async function main() {
  const { SEED_CORRIDORS, SEED_STOPS, SEED_SLABS } = await import(
    `file://${fixturesPath.replace(/\\/g, "/")}`
  );

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();

  try {
    const now = new Date();
    const validExpiry = new Date(now.getTime() + 180 * 24 * 60 * 60 * 1000).toISOString();
    const expiredDate = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000).toISOString();

    // 1. Seed sample vehicles & valid/expired compliance records in ops.vehicle_compliance
    const complianceSeeds = [
      {
        vehicleId: "veh-jk02-101",
        registrationNumber: "JK02-AB-1101",
        corridorId: SEED_CORRIDORS[0].id,
        driverId: "drv-jammu-001",
        conductorId: "cond-jammu-001",
        fitnessExpiry: validExpiry,
        insuranceExpiry: validExpiry,
        routePermitExpiry: validExpiry,
        crewKycExpiry: validExpiry,
        notes: "Valid Jammu Matador - Janipur to Bikram Chowk",
      },
      {
        vehicleId: "veh-jk02-102",
        registrationNumber: "JK02-CD-2202",
        corridorId: SEED_CORRIDORS[1].id,
        driverId: "drv-jammu-002",
        conductorId: "cond-jammu-002",
        fitnessExpiry: validExpiry,
        insuranceExpiry: validExpiry,
        routePermitExpiry: validExpiry,
        crewKycExpiry: validExpiry,
        notes: "Valid Jammu Matador - Talab Tillo to Jewel",
      },
      {
        vehicleId: "veh-jk02-expired",
        registrationNumber: "JK02-EX-9999",
        corridorId: SEED_CORRIDORS[2].id,
        driverId: "drv-jammu-003",
        conductorId: "cond-jammu-003",
        fitnessExpiry: expiredDate,
        insuranceExpiry: validExpiry,
        routePermitExpiry: expiredDate,
        crewKycExpiry: validExpiry,
        notes: "Expired fitness & route permit for compliance gate testing",
      },
    ];

    for (const row of complianceSeeds) {
      await client.query(
        `INSERT INTO ops.vehicle_compliance
           (vehicle_id, registration_number, corridor_id, driver_id, conductor_id,
            fitness_expiry, insurance_expiry, route_permit_expiry, crew_kyc_expiry, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (vehicle_id) DO UPDATE SET
           registration_number = EXCLUDED.registration_number,
           corridor_id = EXCLUDED.corridor_id,
           fitness_expiry = EXCLUDED.fitness_expiry,
           insurance_expiry = EXCLUDED.insurance_expiry,
           route_permit_expiry = EXCLUDED.route_permit_expiry,
           crew_kyc_expiry = EXCLUDED.crew_kyc_expiry,
           notes = EXCLUDED.notes`,
        [
          row.vehicleId,
          row.registrationNumber,
          row.corridorId,
          row.driverId,
          row.conductorId,
          row.fitnessExpiry,
          row.insuranceExpiry,
          row.routePermitExpiry,
          row.crewKycExpiry,
          row.notes,
        ],
      );
    }

    // 2. Seed demo rider wallet accounts in ledger.accounts & ledger.wallet_balances
    const demoRiderId = "rider-jammu-demo-001";
    const availCode = `RIDER_AVAILABLE:${demoRiderId}`;
    const holdCode = `RIDER_HOLD:${demoRiderId}`;

    await client.query(
      `INSERT INTO ledger.accounts (code, account_type, owner_entity_id)
       VALUES ($1, 'RIDER_AVAILABLE', $2), ($3, 'RIDER_HOLD', $2)
       ON CONFLICT (code) DO NOTHING`,
      [availCode, demoRiderId, holdCode],
    );

    await client.query(
      `INSERT INTO ledger.wallet_balances (rider_id, available_paise, held_paise)
       VALUES ($1, 10000, 0)
       ON CONFLICT (rider_id) DO NOTHING`,
      [demoRiderId],
    );

    console.log(
      `Seeded ${SEED_CORRIDORS.length} Jammu corridors (${SEED_STOPS.length} hubs, ${SEED_SLABS.length} fare slabs from contracts), ` +
        `${complianceSeeds.length} compliance vehicles, and demo rider ${demoRiderId}.`,
    );
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
