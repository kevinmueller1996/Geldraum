import type { MetadataRoute } from "next";
import { publicPages, siteUrl } from "./public-pages";

export default function sitemap(): MetadataRoute.Sitemap {
  return Object.keys(publicPages).map(path => ({ url: siteUrl + path }));
}
