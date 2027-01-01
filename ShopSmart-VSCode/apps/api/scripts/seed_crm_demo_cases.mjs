import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CrmRepository } from "../src/crm-repository.ts";

const scriptDirectory = fileURLToPath(new URL(".", import.meta.url));
process.loadEnvFile(resolve(scriptDirectory, "../../../.env"));

if (!process.env.SHOPSMART_CRM_DATABASE_URL) {
  throw new Error("SHOPSMART_CRM_DATABASE_URL is not configured");
}

const repository = new CrmRepository();

repository.seedDemoCases()
  .then(async (count) => {
    await repository.close();
    console.log(`Seeded ${count} CRM demo cases`);
  })
  .catch(async (error) => {
    await repository.close();
    console.error(error);
    process.exitCode = 1;
  });
