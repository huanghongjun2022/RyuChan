import { defineMiddleware } from "astro:middleware";
import { getGitHubPosts } from "@/lib/github-posts";

export const onRequest = defineMiddleware(async (context, next) => {
  const { origin, pathname } = context.url;
  const isWritePage = pathname === "/write" || pathname === "/write/";
  const usesLivePosts = isWritePage || /^\/(?:[1-9]\d*\/?|blog(?:\/.*)?|rss\.xml|sitemap\.xml)?$/.test(pathname);
  if (context.isPrerendered || !usesLivePosts) return next();

  try {
    context.locals.blogPosts = await getGitHubPosts(origin, context.locals.runtime?.env?.GITHUB_READ_TOKEN);
  } catch (error) {
    console.error("Unable to load articles from GitHub", error);
    if (isWritePage) return next();
    return new Response("暂时无法读取 GitHub 上的文章，请稍后重试。", {
      status: 503,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "Retry-After": "60",
      },
    });
  }

  const response = await next();
  response.headers.set("Cache-Control", "no-cache");
  return response;
});
