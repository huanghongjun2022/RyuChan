import type { Element, ElementContent, Root, RootContent } from "hast";
import { toHtml } from "hast-util-to-html";
import GithubSlugger from "github-slugger";
import rehypeExternalLinks from "rehype-external-links";
import rehypeKatex from "rehype-katex";
import { refractor } from "refractor/core";
import bash from "refractor/bash";
import c from "refractor/c";
import cpp from "refractor/cpp";
import css from "refractor/css";
import javascript from "refractor/javascript";
import json from "refractor/json";
import markup from "refractor/markup";
import python from "refractor/python";
import typescript from "refractor/typescript";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkMdx from "remark-mdx";
import remarkParse from "remark-parse";
import remarkRehype, { type Options as RehypeOptions } from "remark-rehype";
import { unified } from "unified";
import { rehypeDemoteH1 } from "@/plugins/rehype-demote-h1.mjs";
import type { Heading } from "@/types/data";
import type { BlogPost } from "./github-posts";

for (const language of [bash, c, cpp, css, javascript, json, markup, python, typescript]) {
  refractor.register(language);
}

const componentNames = [
  "Collapse", "Diff", "Error", "FeatureCard", "FriendCard", "GitHubStats", "Info", "Kbd",
  "LinkCard", "NavigationCard", "ProjectCard", "RepositoryCard", "Showcase", "Success",
  "TimeLine", "TocCollapse", "Warning",
] as const;

export type RuntimeComponentName = typeof componentNames[number];
type Data = null | string | number | boolean | Data[] | { [key: string]: Data };
type Props = Record<string, Data>;

type Rule = {
  required?: readonly string[];
  text?: readonly string[];
  links?: readonly string[];
  images?: readonly string[];
  booleans?: readonly string[];
  lists?: readonly string[];
};

const componentRules: Record<RuntimeComponentName, Rule> = {
  Collapse: { text: ["title"] },
  Diff: { required: ["l", "r"], images: ["l", "r"], text: ["leftAlt", "rightAlt"] },
  Error: {},
  FeatureCard: { required: ["icon"], text: ["title", "description", "icon"] },
  FriendCard: { required: ["name", "avatar", "url"], text: ["name", "description", "badge"], links: ["url"], images: ["avatar"] },
  GitHubStats: { required: ["username"], text: ["username", "repositoryName"], booleans: ["showCommitGraph"] },
  Info: {},
  Kbd: { text: ["size"] },
  LinkCard: { required: ["url"], text: ["title", "desc", "badge", "icon", "target"], links: ["url"], images: ["img"], lists: ["categories"] },
  NavigationCard: { required: ["name", "avatar", "url"], text: ["name", "description", "category", "badge", "badgeIcon", "id"], links: ["url"], images: ["avatar"] },
  ProjectCard: { required: ["name", "avatar", "url"], text: ["name", "description", "badge"], links: ["url", "github", "npm"], images: ["avatar"], lists: ["tags"] },
  RepositoryCard: { required: ["repo"], text: ["repo"], images: ["image"], booleans: ["isPinned"] },
  Showcase: { required: ["url"], text: ["name"], links: ["url"] },
  Success: {},
  TimeLine: { required: ["items"] },
  TocCollapse: { text: ["title"] },
  Warning: {},
};

export type RuntimeMarkdownBlock =
  | { kind: "html"; html: string }
  | { kind: "code"; language: string; html: string }
  | { kind: "component"; name: RuntimeComponentName; props: Props; children: RuntimeMarkdownBlock[] };

type EmbeddedComponent = { name: RuntimeComponentName; props: Props };
type RenderedPost = { blocks: RuntimeMarkdownBlock[]; headings: Heading[] };
const renderedPosts = new WeakMap<BlogPost, Promise<RenderedPost>>();

interface Expression {
  type: string;
  value?: unknown;
  expression?: Expression;
  elements?: (Expression | null)[];
  properties?: {
    type: string;
    kind?: string;
    computed?: boolean;
    key?: { type: string; name?: string; value?: unknown };
    value?: Expression;
  }[];
}

interface MdxElement {
  name: string | null;
  attributes: {
    type: string;
    name?: string;
    value?: string | null | { data?: { estree?: { body: Expression[] } } };
  }[];
}

// Accept only data literals in MDX props; imports, calls and variable references never run.
function readLiteral(node: Expression | undefined, depth = 0): Data | undefined {
  if (!node || depth > 12) return;
  switch (node.type) {
    case "ExpressionStatement":
      return readLiteral(node.expression, depth + 1);
    case "Literal": {
      const value = node.value;
      if (value === null || ["string", "number", "boolean"].includes(typeof value)) {
        return value as Data;
      }
      return;
    }
    case "ArrayExpression": {
      const values = (node.elements ?? []).map((item) => readLiteral(item ?? undefined, depth + 1));
      if (values.every((value): value is Data => value !== undefined)) return values;
      return;
    }
    case "ObjectExpression": {
      const result: Props = Object.create(null);
      for (const property of node.properties ?? []) {
        if (property.type !== "Property" || property.kind !== "init" || property.computed) return;
        const key = property.key?.type === "Identifier" ? property.key.name : property.key?.value;
        if (typeof key !== "string" || ["__proto__", "constructor", "prototype"].includes(key)) return;
        const value = readLiteral(property.value, depth + 1);
        if (value === undefined) return;
        result[key] = value;
      }
      return result;
    }
  }
}

const urlBase = "https://ryuchan.invalid/";

function safeUrl(value: string, image = false): string | undefined {
  try {
    const { protocol } = new URL(value, urlBase);
    if (protocol === "http:" || protocol === "https:") return value;
    if (!image && (protocol === "mailto:" || protocol === "tel:")) return value;
  } catch {
    // Omit malformed links.
  }
}

function isRecord(value: Data): value is Props {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function componentProps(
  component: RuntimeComponentName,
  attributes: MdxElement["attributes"],
  assetUrl: BlogPost["assetUrl"],
): Props | undefined {
  const input: Props = Object.create(null);
  for (const attr of attributes) {
    if (attr.type !== "mdxJsxAttribute" || !attr.name) continue;
    const value = attr.value == null ? true
      : typeof attr.value === "string" ? attr.value
        : readLiteral(attr.value.data?.estree?.body[0]);
    if (value !== undefined) input[attr.name] = value;
  }

  const rule = componentRules[component];
  const props: Props = {};
  for (const key of rule.text ?? []) {
    const value = input[key];
    if (typeof value === "string") props[key] = value;
  }
  for (const key of rule.links ?? []) {
    const value = input[key];
    if (typeof value !== "string") continue;
    const url = safeUrl(value);
    if (url) props[key] = url;
  }
  for (const key of rule.images ?? []) {
    const value = input[key];
    if (typeof value !== "string") continue;
    const url = safeUrl(value, true);
    if (url) props[key] = assetUrl(url);
  }
  for (const key of rule.booleans ?? []) {
    if (typeof input[key] === "boolean") props[key] = input[key];
  }
  for (const key of rule.lists ?? []) {
    const list = input[key];
    if (Array.isArray(list) && list.every((value) => typeof value === "string")) props[key] = list;
  }

  switch (component) {
    case "FeatureCard":
      if (typeof input.color === "string" && /^(?:#[a-f0-9]{3,8}|[a-z]+|(?:oklch|rgba?|hsla?)\([0-9.\s%,/]+\))$/i.test(input.color)) {
        props.color = input.color;
      }
      break;
    case "GitHubStats":
      if (typeof props.username !== "string" || !/^[a-z0-9-]+$/i.test(props.username)) return;
      if (typeof props.repositoryName === "string" && !/^[a-z0-9_.-]+$/i.test(props.repositoryName)) return;
      break;
    case "RepositoryCard":
      if (typeof props.repo !== "string" || !/^[a-z0-9-]+\/[a-z0-9_.-]+$/i.test(props.repo)) return;
      break;
    case "Kbd":
      if (props.size !== "sm" && props.size !== "md" && props.size !== "lg") delete props.size;
      break;
    case "ProjectCard":
      if (typeof input.year === "number") props.year = input.year;
      break;
    case "Showcase":
      if (typeof props.url !== "string" || !/^https?:\/\//i.test(props.url)) return;
      break;
    case "TimeLine":
      if (Array.isArray(input.items)) {
        props.items = input.items.filter((item) => isRecord(item) && typeof item.year === "string" && typeof item.event === "string");
      }
      break;
    case "TocCollapse":
      if (Array.isArray(input.headings)) {
        props.headings = input.headings.filter((item) => isRecord(item) && typeof item.id === "string" &&
          typeof item.text === "string" && typeof item.level === "number");
      }
      break;
  }
  if (rule.required?.some((key) => !props[key])) return;
  return props;
}

function markdownText(node: RootContent | ElementContent): string {
  if (node.type === "text") return node.value;
  if (node.type !== "element") return "";
  if (node.tagName === "img" && typeof node.properties.alt === "string") return node.properties.alt;
  return node.children.map(markdownText).join("");
}

function codeBlock(node: Element): RuntimeMarkdownBlock | undefined {
  const code = node.children[0];
  if (node.tagName !== "pre" || code?.type !== "element" || code.tagName !== "code") return;
  const classes = code.properties.className;
  const token = Array.isArray(classes) && classes.find((item) => String(item).startsWith("language-"));
  const language = token ? String(token).slice("language-".length) : "text";
  const source = code.children.map(markdownText).join("").replace(/\n$/, "");
  if (!refractor.registered(language)) {
    return { kind: "code", language, html: toHtml({ type: "text", value: source }) };
  }
  try {
    return { kind: "code", language, html: toHtml(refractor.highlight(source, language)) };
  } catch {
    return { kind: "code", language, html: toHtml({ type: "text", value: source }) };
  }
}

function makeBlocks(
  node: Root | RootContent,
  components: EmbeddedComponent[],
): RuntimeMarkdownBlock[] {
  if (node.type === "root") {
    return node.children.flatMap((child) => makeBlocks(child, components));
  }
  if (node.type !== "element") return [{ kind: "html", html: toHtml(node) }];

  const code = codeBlock(node);
  if (code) return [code];
  const children = node.children.flatMap((child) => makeBlocks(child, components));
  if (node.tagName === "ryuchan-mdx") {
    const component = components[Number(node.properties.component)];
    return component ? [{ kind: "component", ...component, children }] : children;
  }

  if (children.length === 0) return [{ kind: "html", html: toHtml(node) }];
  const marker = { type: "comment", value: "ryuchan-markdown-children" } as const;
  const [open, close] = toHtml({ ...node, children: [marker] }).split("<!--ryuchan-markdown-children-->");
  if (children.every((child) => child.kind === "html")) {
    return [{ kind: "html", html: open + children.map((child) => child.html).join("") + close }];
  }

  return [{ kind: "html", html: open }, ...children, { kind: "html", html: close }];
}

async function parseMarkdown(post: BlogPost, useMdx: boolean): Promise<RenderedPost> {
  const components: EmbeddedComponent[] = [];
  const headings: Heading[] = [];
  const slugger = new GithubSlugger();
  const processor = unified().use(remarkParse).use(remarkGfm).use(remarkMath);
  if (useMdx) processor.use(remarkMdx);

  const mdxElement: NonNullable<NonNullable<RehypeOptions["handlers"]>["mdxJsxFlowElement"]> = (state, node) => {
    const element = node as unknown as MdxElement;
    const children = state.all(node) as ElementContent[];
    const name = componentNames.find((allowed) => allowed === element.name);
    const props = name ? componentProps(name, element.attributes, post.assetUrl) : undefined;
    if (!name || !props) return children;
    const id = components.push({ name, props }) - 1;
    return { type: "element", tagName: "ryuchan-mdx", properties: { component: id }, children };
  };
  processor.use(remarkRehype, {
    handlers: {
      mdxJsxFlowElement: mdxElement,
      mdxJsxTextElement: mdxElement,
      mdxFlowExpression: () => undefined,
      mdxTextExpression: () => undefined,
      mdxjsEsm: () => undefined,
    },
  });

  processor.use(rehypeDemoteH1).use(() => (tree: Root) => {
    const walk = (node: Root | RootContent | ElementContent) => {
      if (node.type === "element") {
        if (node.tagName === "img" && typeof node.properties.src === "string") {
          const src = safeUrl(node.properties.src, true);
          if (src) node.properties.src = post.assetUrl(src);
          else delete node.properties.src;
        }
        if (node.tagName === "a" && typeof node.properties.href === "string" && !safeUrl(node.properties.href)) {
          delete node.properties.href;
        }
        if (/^h[1-6]$/.test(node.tagName)) {
          const text = markdownText(node);
          const slug = slugger.slug(text) || slugger.slug("section");
          node.properties.id = slug;
          headings.push({ depth: Number(node.tagName[1]), slug, text });
        }
      }
      if (node.type === "root" || node.type === "element") node.children.forEach(walk);
    };
    walk(tree);
  }).use(rehypeKatex).use(rehypeExternalLinks, { content: { type: "text", value: "↗" } });

  const tree = await processor.run(processor.parse(post.body)) as Root;
  return { blocks: makeBlocks(tree, components), headings };
}

export function renderRuntimePost(post: BlogPost): Promise<RenderedPost> {
  const cached = renderedPosts.get(post);
  if (cached) return cached;
  const rendered = post.format === "mdx"
    ? parseMarkdown(post, true).catch(() => parseMarkdown(post, false))
    : parseMarkdown(post, false);
  renderedPosts.set(post, rendered);
  void rendered.catch(() => renderedPosts.delete(post));
  return rendered;
}
