import type { APIRoute } from "astro";

export const prerender = false;

export const GET: APIRoute = ({ locals, site, url }) => {
  const entries = (locals.blogPosts ?? []).map(({ slug, data }) => {
    const path = slug.split("/").map(encodeURIComponent).join("/");
    const location = new URL(`/blog/${path}/`, site ?? url).href.replaceAll("&", "&amp;");
    const updated = (data.updated ?? data.pubDate).toISOString();
    return `  <url><loc>${location}</loc><lastmod>${updated}</lastmod></url>`;
  });
  const xml = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...entries, '</urlset>'].join("\n");

  return new Response(xml, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
};
