/**
 * Local utility to hash an administrator password into the PHC format required by
 * Worker secret `ADMIN_PASSWORD_HASH` (PBKDF2-HMAC-SHA256, 100,000 iterations, 16B CSPRNG salt).
 * Never stores, commits, or echoes plaintext passwords outside terminal input.
 *
 * Usage:
 *   cd worker
 *   npm run hash:password
 */
import readline from "node:readline";
import { hashPassword } from "../src/utils/password.js";

function promptHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stderr,
      terminal: Boolean(process.stdin.isTTY),
    });

    if (process.stdin.isTTY) {
      const origWrite = rl._writeToOutput;
      rl._writeToOutput = function maskedWrite(str) {
        if (str.includes(question)) {
          origWrite.call(this, question);
        } else {
          origWrite.call(this, "*");
        }
      };
    }

    rl.question(question, (answer) => {
      rl.close();
      process.stderr.write("\n");
      resolve(answer);
    });
  });
}

async function main() {
  const pw1 = await promptHidden("Enter administrator password (min 12 chars recommended): ");
  if (!pw1 || pw1.length < 12) {
    console.error("Password must be at least 12 characters.");
    process.exit(1);
  }
  const pw2 = await promptHidden("Confirm administrator password: ");
  if (pw1 !== pw2) {
    console.error("Passwords do not match.");
    process.exit(1);
  }

  const pepper = process.env.ADMIN_PASSWORD_PEPPER || "";
  const hash = await hashPassword(pw1, { pepper });
  console.log("\nGenerated ADMIN_PASSWORD_HASH (store via `wrangler secret put ADMIN_PASSWORD_HASH` or local `.dev.vars`):");
  console.log(hash);
}

main().catch((err) => {
  console.error("Failed to generate hash:", err instanceof Error ? err.message : err);
  process.exit(1);
});
