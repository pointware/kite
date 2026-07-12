import { access, readFile } from "node:fs/promises";

const manifest = JSON.parse(await readFile(new URL("./manifest.json", import.meta.url), "utf8"));
const errors = [];
for (const path of manifest.files) {
  try {
    await access(new URL(`./dist/${path}`, import.meta.url));
  } catch {
    errors.push(`missing dist/${path}`);
  }
}
if (!manifest.files.includes(manifest.entrypoint)) errors.push("entrypoint is not declared in manifest.files");
if (!manifest.capabilities.records.enabled) errors.push("records capability must be enabled");
if (manifest.capabilities.resources.enabled) errors.push("resources capability must remain disabled");
if (new Set(manifest.files).size !== manifest.files.length) errors.push("manifest contains duplicate files");
if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log(`Verified ${manifest.files.length} artifact files and records capability.`);
