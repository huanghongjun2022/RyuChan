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
const STALE_REF_SECONDS = 15 * 60;
const IMMUTABLE_CACHE_SECONDS = 24 * 60 * 60;
const SHA = /^[0-9a-f]{40}$/;
const { OWNER, REPO, BRANCH } = GITHUB_CONFIG;
const repository = `${encodeURIComponent(OWNER)}/${encodeURIComponent(REPO)}`;
const api = `https://api.github.com/repos/${repository}`;
const raw = `https://raw.githubusercontent.com/${repository}`;

let resolvedPosts: { revision: string; posts: BlogPost[]; checkedAt: number } | undefined;
let localRef: { revision: string; expiresAt: number } | undefined;

class GitHubReadError extends Error {
  constructor(message: string, readonly temporary: boolean) {
    super(message);
  }
}

interface PostResult {
  posts: BlogPost[];
  source: "github" | "cached" | "deployment" | "partial";
}

function encodePath(path: string) {
  return path.split("/").map(encodeURIComponent).join("/");
}

function cacheForPages(): Cache | undefined {
  return (globalThis.caches as (CacheStorage & { default?: Cache }) | undefined)?.default;
}

async function fetchText(origin: string, url: string, key: string, ttl: number, token?: string, staleTtl = ttl) {
  const cache = cacheForPages();
  const cacheKey = new URL(`/.github-post-cache/${repository}/${key}`, origin);
  const cached = await cache?.match(cacheKey).catch(() => undefined);
  const cachedAt = Number(cached?.headers.get("X-RyuChan-Cached-At"));
  const cacheAge = (Date.now() - cachedAt) / 1000;
  if (cached && (staleTtl === ttl || cacheAge < ttl)) return { text: await cached.text(), stale: false };

  const headers = new Headers();
  if (url.startsWith(`${api}/`)) {
    headers.set("Accept", "application/vnd.github+json");
    headers.set("X-GitHub-Api-Version", "2022-11-28");
    headers.set("User-Agent", "RyuChan-blog");
    if (token) headers.set("Authorization", `Bearer ${token}`);
  }

  let text: string;
  try {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
    if (!response.ok) {
      const rateLimited = response.status === 403 && (response.headers.get("X-RateLimit-Remaining") === "0" || response.headers.has("Retry-After"));
      const missingListedBlob = response.status === 404 && key.startsWith("blob/");
      const temporary = rateLimited || missingListedBlob || [408, 429].includes(response.status) || response.status >= 500;
      throw new GitHubReadError(`GitHub ${key} returned HTTP ${response.status}`, temporary);
    }
    text = await response.text();
  } catch (error) {
    const failure = error instanceof GitHubReadError ? error : new GitHubReadError(`GitHub ${key} request did not complete`, true);
    if (!failure.temporary || !cached || cacheAge >= staleTtl) throw failure;
    console.warn(`${failure.message}; using the cached GitHub response`);
    return { text: await cached.text(), stale: true };
  }

  if (cache) {
    await cache.put(cacheKey, new Response(text, {
      headers: { "Cache-Control": `public, max-age=${staleTtl}`, "X-RyuChan-Cached-At": String(Date.now()) },
    })).catch(() => {});
  }
  return { text, stale: false };
}

async function getRevision(origin: string, token?: string) {
  if (!cacheForPages() && localRef && localRef.expiresAt > Date.now()) return { revision: localRef.revision, stale: false };

  const { text, stale } = await fetchText(
    origin,
    `${api}/git/ref/heads/${encodePath(BRANCH)}`,
    `ref/${encodePath(BRANCH)}`,
    REF_CACHE_SECONDS,
    token,
    STALE_REF_SECONDS,
  );
  const ref = JSON.parse(text);
  const revision: unknown = ref?.object?.sha;
  if (typeof revision !== "string" || !SHA.test(revision)) throw new Error("Invalid GitHub revision");

  if (!stale) localRef = { revision, expiresAt: Date.now() + REF_CACHE_SECONDS * 1000 };
  return { revision, stale };
}

function readPost(path: string, revision: string | undefined, text: string): BlogPost | undefined {
  const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const { data, content } = parseFrontmatter(normalized);
  const parsed = blogSchema.safeParse(data);
  if (!parsed.success) {
    console.warn(`Skipping invalid blog frontmatter: ${path}`);
    return;
  }
  if (parsed.data.draft) return;

  const defaultSlug = path.slice(POST_DIRECTORY.length).replace(/\.mdx?$/i, "")
    .split("/").map((segment) => slugify(segment)).join("/");
  const slug = typeof data?.slug === "string" && data.slug ? data.slug : defaultSlug;
  if (!slug || slug.split("/").some((segment: string) => !segment || /^\.{1,2}$|[?#\\]/.test(segment))) return;

  const assetUrl = (path: string) => {
    if (!revision || !path.startsWith("/images/")) return path;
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
    format: path.toLowerCase().endsWith(".mdx") ? "mdx" : "md",
    filePath: path,
    assetUrl,
  };
}

function deploymentPosts() {
  return Object.entries(__RYUCHAN_BLOG_SNAPSHOT__).flatMap(([path, file]) => {
    const post = readPost(path, undefined, file.text);
    return post ? [post] : [];
  });
}

async function getTree(origin: string, revision: string, token?: string): Promise<TreeEntry[]> {
  const { text } = await fetchText(
    origin, `${api}/git/trees/${revision}?recursive=1`, `tree/${revision}`, IMMUTABLE_CACHE_SECONDS, token,
  );
  const listing = JSON.parse(text);
  if (listing.truncated || !Array.isArray(listing.tree)) throw new Error("Incomplete GitHub article tree");
  return listing.tree;
}

export async function getGitHubPosts(origin: string, token?: string): Promise<PostResult> {
  let ref: Awaited<ReturnType<typeof getRevision>>;
  let tree: TreeEntry[];
  try {
    ref = await getRevision(origin, token);
    if (resolvedPosts?.revision === ref.revision) {
      if (!ref.stale) resolvedPosts.checkedAt = Date.now();
      return { posts: resolvedPosts.posts, source: ref.stale ? "cached" : "github" };
    }
    tree = await getTree(origin, ref.revision, token);
  } catch (error) {
    if (!(error instanceof GitHubReadError) || !error.temporary) throw error;
    console.warn(`${error.message}; using previously available articles`);
    if (resolvedPosts && Date.now() - resolvedPosts.checkedAt < STALE_REF_SECONDS * 1000) {
      return { posts: resolvedPosts.posts, source: "cached" };
    }
    return { posts: deploymentPosts(), source: "deployment" };
  }

  const { revision, stale } = ref;
  const files = tree.filter((file) =>
    file.type === "blob" && /^100[67]\d\d$/.test(file.mode) && file.path.startsWith(POST_DIRECTORY)
    && /\.mdx?$/i.test(file.path) && SHA.test(file.sha),
  );
  const posts: BlogPost[] = [];
  const slugs = new Set<string>();
  let partial = false;
  for (let start = 0; start < files.length; start += 4) {
    const batch = await Promise.all(files.slice(start, start + 4).map(async (file) => {
      const deployed = __RYUCHAN_BLOG_SNAPSHOT__[file.path];
      try {
        const text = deployed?.sha === file.sha ? deployed.text : (await fetchText(
          origin, `${raw}/${revision}/${encodePath(file.path)}`, `blob/${file.sha}`, IMMUTABLE_CACHE_SECONDS,
        )).text;
        return readPost(file.path, revision, text);
      } catch (error) {
        if (!(error instanceof GitHubReadError) || !error.temporary) throw error;
        partial = true;
        console.warn(`${error.message}; ${file.path} is temporarily unavailable`);
      }
    }));
    for (const post of batch) {
      if (!post || slugs.has(post.slug)) continue;
      slugs.add(post.slug);
      posts.push(post);
    }
  }

  if (!partial && !stale) resolvedPosts = { revision, posts, checkedAt: Date.now() };
  return { posts, source: partial ? "partial" : stale ? "cached" : "github" };
}
