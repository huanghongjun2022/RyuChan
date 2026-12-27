import type { CollectionEntry } from "astro:content";
import { slug as slugify } from "github-slugger";
import { GITHUB_CONFIG } from "@/consts";
import { getReadingStats } from "@/plugins/remark-reading-time.mjs";
import { blogSchema } from "./blog-schema";
import { parseFrontmatter } from "./frontmatter";

export interface BlogPost {
  slug: string;
  body: string;
  data: CollectionEntry<"blog">["data"];
  remarkPluginFrontmatter: { totalCharCount: string; readingTime: string };
  format: "md" | "mdx";
  filePath: string;
  assetUrl: (path: string) => string;
}

interface TreeEntry {
  path: string;
  type: string;
  mode: string;
  sha: string;
}

declare const __RYUCHAN_BLOG_SNAPSHOT__: Record<string, { sha: string; text: string }>;

const POST_DIRECTORY = "src/content/blog/";
const REF_CACHE_SECONDS = 60;
const IMMUTABLE_CACHE_SECONDS = 24 * 60 * 60;
const SHA = /^[0-9a-f]{40}$/;
const { OWNER, REPO, BRANCH } = GITHUB_CONFIG;
const repository = `${encodeURIComponent(OWNER)}/${encodeURIComponent(REPO)}`;
const api = `https://api.github.com/repos/${repository}`;
const raw = `https://raw.githubusercontent.com/${repository}`;

let resolvedPosts: { revision: string; posts: BlogPost[] } | undefined;
let localRef: { revision: string; expiresAt: number } | undefined;

function encodePath(path: string) {
  return path.split("/").map(encodeURIComponent).join("/");
}

function cacheForPages(): Cache | undefined {
  return (globalThis.caches as (CacheStorage & { default?: Cache }) | undefined)?.default;
}

async function fetchText(origin: string, url: string, key: string, ttl: number, token?: string) {
  const cache = cacheForPages();
  const cacheKey = new URL(`/.github-post-cache/${repository}/${key}`, origin);
  const cached = await cache?.match(cacheKey).catch(() => undefined);
  if (cached) return cached.text();

  const headers = new Headers();
  if (url.startsWith(`${api}/`)) {
    headers.set("Accept", "application/vnd.github+json");
    headers.set("X-GitHub-Api-Version", "2022-11-28");
    headers.set("User-Agent", "RyuChan-blog");
    if (token) headers.set("Authorization", `Bearer ${token}`);
  }

  const response = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`GitHub content request failed (${response.status})`);

  const text = await response.text();
  if (cache) {
    await cache.put(cacheKey, new Response(text, {
      headers: { "Cache-Control": `public, max-age=${ttl}` },
    })).catch(() => {});
  }
  return text;
}

async function getRevision(origin: string, token?: string) {
  if (!cacheForPages() && localRef && localRef.expiresAt > Date.now()) return localRef.revision;

  const ref = JSON.parse(await fetchText(
    origin,
    `${api}/git/ref/heads/${encodePath(BRANCH)}`,
    `ref/${encodePath(BRANCH)}`,
    REF_CACHE_SECONDS,
    token,
  ));
  const revision: unknown = ref?.object?.sha;
  if (typeof revision !== "string" || !SHA.test(revision)) throw new Error("Invalid GitHub revision");

  localRef = { revision, expiresAt: Date.now() + REF_CACHE_SECONDS * 1000 };
  return revision;
}

function readPost(file: TreeEntry, revision: string, text: string): BlogPost | undefined {
  const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const { data, content } = parseFrontmatter(normalized);
  const parsed = blogSchema.safeParse(data);
  if (!parsed.success) {
    console.warn(`Skipping invalid blog frontmatter: ${file.path}`);
    return;
  }
  if (parsed.data.draft) return;

  const defaultSlug = file.path.slice(POST_DIRECTORY.length).replace(/\.mdx?$/i, "")
    .split("/").map((segment) => slugify(segment)).join("/");
  const slug = typeof data?.slug === "string" && data.slug ? data.slug : defaultSlug;
  if (!slug || slug.split("/").some((segment: string) => !segment || /^\.{1,2}$|[?#\\]/.test(segment))) return;

  const assetUrl = (path: string) => {
    if (!path.startsWith("/images/")) return path;
    const asset = new URL(path, "https://assets.invalid");
    if (!asset.pathname.startsWith("/images/")) return path;
    return `${raw}/${revision}/public${asset.pathname}${asset.search}${asset.hash}`;
  };
  const stats = getReadingStats(content);

  return {
    slug,
    body: content,
    data: { ...parsed.data, image: parsed.data.image ? assetUrl(parsed.data.image) : undefined },
    remarkPluginFrontmatter: {
      totalCharCount: String(stats.totalCharCount),
      readingTime: String(stats.readingTime),
    },
    format: file.path.toLowerCase().endsWith(".mdx") ? "mdx" : "md",
    filePath: file.path,
    assetUrl,
  };
}

export async function getGitHubPosts(origin: string, token?: string): Promise<BlogPost[]> {
  const revision = await getRevision(origin, token);
  if (resolvedPosts?.revision === revision) return resolvedPosts.posts;

  const listing = JSON.parse(await fetchText(
    origin, `${api}/git/trees/${revision}?recursive=1`, `tree/${revision}`, IMMUTABLE_CACHE_SECONDS, token,
  ));
  if (listing.truncated || !Array.isArray(listing.tree)) throw new Error("Incomplete GitHub article tree");

  const files = (listing.tree as TreeEntry[]).filter((file) =>
    file.type === "blob" && /^100[67]\d\d$/.test(file.mode) && file.path.startsWith(POST_DIRECTORY)
    && /\.mdx?$/i.test(file.path) && SHA.test(file.sha),
  );
  const posts: BlogPost[] = [];
  const slugs = new Set<string>();
  for (let start = 0; start < files.length; start += 4) {
    const batch = await Promise.all(files.slice(start, start + 4).map(async (file) => {
      const deployed = __RYUCHAN_BLOG_SNAPSHOT__[file.path];
      const text = deployed?.sha === file.sha ? deployed.text : await fetchText(
        origin, `${raw}/${revision}/${encodePath(file.path)}`, `blob/${file.sha}`, IMMUTABLE_CACHE_SECONDS,
      );
      return readPost(file, revision, text);
    }));
    for (const post of batch) {
      if (!post || slugs.has(post.slug)) continue;
      slugs.add(post.slug);
      posts.push(post);
    }
  }

  resolvedPosts = { revision, posts };
  return posts;
}
