import { BLOG_PAGE_SIZE } from "@config";
import type { Page } from "@/types/data";
import { sortPostsByPinAndDate } from "./blogUtils";
import type { BlogPost } from "./github-posts";

export function decodeBlogFilter(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function getBlogPage(
  posts: BlogPost[],
  segment: string | undefined,
  baseUrl: string,
  numberedBaseUrl = baseUrl,
): Page | null {
  const current = segment === undefined ? 1 : Number(segment);
  if (segment !== undefined && (!/^[1-9]\d*$/.test(segment) || !Number.isSafeInteger(current))) {
    return null;
  }

  const lastPage = Math.max(1, Math.ceil(posts.length / BLOG_PAGE_SIZE));
  if (current > lastPage) return null;

  const pageUrl = (page: number) => page === 1 ? baseUrl : `${numberedBaseUrl.replace(/\/$/, "")}/${page}`;
  const offset = (current - 1) * BLOG_PAGE_SIZE;

  return {
    current,
    data: posts.slice(offset, offset + BLOG_PAGE_SIZE),
    size: BLOG_PAGE_SIZE,
    total: posts.length,
    url: {
      prev: current > 1 ? pageUrl(current - 1) : undefined,
      next: current < lastPage ? pageUrl(current + 1) : undefined,
    },
  };
}

export function getMainBlogPage(
  posts: BlogPost[],
  segment: string | undefined,
  baseUrl: string,
  numberedBaseUrl = baseUrl,
) {
  return getBlogPage(sortPostsByPinAndDate(posts), segment, baseUrl, numberedBaseUrl);
}
