import type { APIRoute } from "astro";

export const GET: APIRoute = ({ site }) => {
  const staticSitemap = new URL("sitemap-index.xml", site);
  const blogSitemap = new URL("sitemap.xml", site);
  const robots = `User-agent: *\nAllow: /\nSitemap: ${staticSitemap.href}\nSitemap: ${blogSitemap.href}\n`;
  return new Response(robots, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
