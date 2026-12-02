import { execSync } from "node:child_process";

// Runs one time before the tests: apply all migrations to the test database,
// then seed the roles and permissions (registration needs the default role).
export default function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgresql://docuchat:docuchat@localhost:5442/docuchat_test";
  const env = { ...process.env, DATABASE_URL: url, NODE_ENV: "test", SEED_ADMIN_EMAIL: "", SEED_ADMIN_PASSWORD: "" };
  execSync("npx prisma migrate deploy", { env, stdio: "pipe" });
  execSync("npx tsx prisma/seed.ts", {
    env: {
      ...env,
      JWT_ACCESS_SECRET: "test-access-secret-test-access-secret-0001",
      JWT_REFRESH_SECRET: "test-refresh-secret-test-refresh-secret-002",
    },
    stdio: "pipe",
  });
}
