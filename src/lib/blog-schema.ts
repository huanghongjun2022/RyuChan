import { z } from "astro/zod";

const unique = (items: string[]) => new Set(items).size === items.length;

export const blogSchema = z.object({
  title: z.string(),
  description: z.string(),
  pubDate: z.coerce.date(),
  updated: z.coerce.date().optional(),
  image: z.string().optional(),
  badge: z.string().optional(),
  draft: z.boolean().default(false),
  categories: z.array(z.string()).refine(unique, { message: "categories must be unique" }).optional(),
  tags: z.array(z.string()).refine(unique, { message: "tags must be unique" }).optional(),
});
