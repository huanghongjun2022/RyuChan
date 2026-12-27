import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../", import.meta.url));

export function getSiteIconInclude() {
  const { dependencies, devDependencies } = require("../package.json");
  const packages = Object.keys({ ...dependencies, ...devDependencies })
    .filter((name) => name.startsWith("@iconify-json/"));
  const iconSets = new Map(packages.map((name) => [
    name.split("/")[1], require(`${name}/icons.json`),
  ]));
  const selected = new Map([...iconSets.keys()].map((prefix) => [prefix, new Set()]));

  const sourceFiles = readdirSync(join(root, "src"), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(?:astro|[cm]?[jt]sx?|mdx?|ya?ml)$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name));
  sourceFiles.push(join(root, "ryuchan.config.yaml"));

  for (const path of sourceFiles) {
    const source = readFileSync(path, "utf8");
    for (const [, prefix, name] of source.matchAll(/\b([a-z][a-z\d-]*):([a-z\d][a-z\d-]*)\b/g)) {
      const collection = iconSets.get(prefix);
      if (collection && (Object.hasOwn(collection.icons, name) || Object.hasOwn(collection.aliases ?? {}, name))) {
        selected.get(prefix).add(name);
      }
    }
  }

  // Keep small, commonly used MDX icons available for posts added after deployment.
  selected.set("lucide", new Set(["*"]));
  selected.get("logos")?.add("github-icon");

  // Include every installed prefix explicitly; Astro Icon otherwise bundles the entire set.
  return Object.fromEntries([...selected].map(([prefix, icons]) => [prefix, [...icons].sort()]));
}
