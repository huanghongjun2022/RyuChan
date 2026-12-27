import { defineCollection, z } from "astro:content";
import { blogSchema } from "@/lib/blog-schema";

const blog = defineCollection({
  type: "content",
  schema: blogSchema,
});

const about = defineCollection({
  type: "content",
  schema: z.object({
    title: z.string(),
    displayName: z.string().optional(),
    avatar: z.string().optional(),
  }),
});

export const collections = { blog, about };
