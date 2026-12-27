import { readFileSync } from "node:fs";
import yaml from "js-yaml";

export const siteConfig = yaml.load(
  readFileSync(new URL("../ryuchan.config.yaml", import.meta.url), "utf8"),
);
