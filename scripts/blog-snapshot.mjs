import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export function readBlogSnapshot() {
  const root = fileURLToPath(new URL("../src/content/blog/", import.meta.url));
  const entries = {};

  function readDirectory(directory, relativePath) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      const relative = `${relativePath}${entry.name}`;
      if (entry.isDirectory()) readDirectory(path, `${relative}/`);
      if (!entry.isFile() || !/\.mdx?$/i.test(relative)) continue;

      const contents = readFileSync(path);
      const sha = createHash("sha1").update(`blob ${contents.length}\0`).update(contents).digest("hex");
      entries[`src/content/blog/${relative}`] = { sha, text: contents.toString("utf8") };
    }
  }

  if (existsSync(root)) readDirectory(root, "");
  return entries;
}
