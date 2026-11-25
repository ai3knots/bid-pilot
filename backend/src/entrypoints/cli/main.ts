// Operator commands. Secrets come from the environment only and are never printed:
//   npm run cli -- create-admin           needs ADMIN_EMAIL and ADMIN_PASSWORD
//   npm run cli -- reset-admin-password   needs ADMIN_EMAIL and ADMIN_PASSWORD
//   npm run cli -- reset-2fa              needs ADMIN_EMAIL (turns two-factor sign-in off for a person who lost their phone)
//   npm run cli -- seed-account           needs FLN_TOKEN and ADMIN_EMAIL (optional ACCOUNT_LABEL)
//   npm run cli -- list-accounts          needs ADMIN_EMAIL
// Output is limited to ids, labels, counts and dates.
import { loadEnv, ConfigError } from "../../config/env.js";
import { createContainer, type Container } from "../../container.js";
import { createLogger } from "../../infra/logging/logger.js";
import { AppError } from "../../shared/errors/appError.js";

const COMMANDS = ["create-admin", "reset-admin-password", "reset-2fa", "seed-account", "list-accounts"] as const;
type Command = (typeof COMMANDS)[number];

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new CliError(`${name} is not set`);
  return value;
}

class CliError extends Error {}

async function adminUser(c: Container) {
  const user = await c.services.users.findByEmail(required("ADMIN_EMAIL"));
  if (!user) throw new CliError("No user with ADMIN_EMAIL exists. Run create-admin first.");
  return user;
}

async function run(command: Command, c: Container): Promise<void> {
  const out = (line: string) => process.stdout.write(`${line}\n`);

  switch (command) {
    case "create-admin": {
      const email = required("ADMIN_EMAIL");
      if (await c.services.users.findByEmail(email)) {
        out("An admin with this email already exists. Nothing changed.");
        return;
      }
      const user = await c.services.users.create({ email, password: required("ADMIN_PASSWORD"), role: "admin" });
      out(`Created admin user #${user.id}.`);
      return;
    }
    case "reset-admin-password": {
      const user = await adminUser(c);
      await c.services.users.setPassword(user.id, required("ADMIN_PASSWORD"));
      out(`Password updated for user #${user.id}. Existing sessions stay valid until they expire.`);
      return;
    }
    case "reset-2fa": {
      const user = await adminUser(c);
      await c.services.users.clearTotp(user.id);
      out(`Two-factor sign-in is now off for user #${user.id}. They can sign in with their password and set it up again.`);
      return;
    }
    case "seed-account": {
      const user = await adminUser(c);
      const label = process.env["ACCOUNT_LABEL"];
      const account = await c.services.accounts.connect(user.id, { token: required("FLN_TOKEN"), ...(label ? { label } : {}) });
      const skills = await c.services.skills.list(account.id);
      out(`Account #${account.id} "${account.label}" is connected (Freelancer user ${account.freelancerUserId}).`);
      out(`Status: ${account.status}. Skills synced: ${skills.length}.`);
      if (account.token) out(`Token stored encrypted; it expires on ${account.token.expiresAt.slice(0, 10)} (${account.token.daysLeft} days).`);
      return;
    }
    case "list-accounts": {
      const user = await adminUser(c);
      const accounts = await c.services.accounts.list(user.id);
      if (!accounts.length) out("No accounts.");
      for (const a of accounts) {
        out(`#${a.id} "${a.label}" status=${a.status} mode=${a.executionMode} token=${a.token ? `${a.token.daysLeft}d left` : "none"}`);
      }
      return;
    }
  }
}

async function main(): Promise<void> {
  const command = process.argv[2] as Command | undefined;
  if (!command || !COMMANDS.includes(command)) throw new CliError(`Usage: npm run cli -- <${COMMANDS.join(" | ")}>`);
  const env = loadEnv();
  const container = createContainer(env, "cli", { logger: createLogger({ level: "warn", service: "cli" }) });
  try {
    await run(command, container);
  } finally {
    for (const closer of container.closers) await closer.close().catch(() => undefined);
  }
}

main().then(
  () => process.exit(0),
  (err: unknown) => {
    // Only messages written to be safe are printed: config problems name variables, AppErrors are client-safe.
    // Anything else could carry connection details, so it is reduced to a fixed line.
    // eslint-disable-next-line no-console
    console.error(err instanceof ConfigError || err instanceof CliError || err instanceof AppError ? err.message : "The command failed unexpectedly.");
    if (err instanceof AppError && err.details) {
      // eslint-disable-next-line no-console
      console.error(JSON.stringify(err.details));
    }
    process.exit(1);
  },
);
