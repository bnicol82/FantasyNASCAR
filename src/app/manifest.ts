import type { MetadataRoute } from "next";

/** Lets phones save the site to the home screen and open it like an app, without the browser's bars. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Fantasy NASCAR",
    short_name: "Fantasy NASCAR",
    description: "Private fantasy leagues for NASCAR, with live scoring and garage swaps.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#000000",
    theme_color: "#0a0e12",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
