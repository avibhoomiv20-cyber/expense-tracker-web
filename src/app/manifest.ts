import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Montaire — Private Wealth Intelligence",
    short_name: "Montaire",
    description: "A private, composed view of your financial life.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f3f0ea",
    theme_color: "#1d4f91",
    orientation: "any",
    categories: ["finance", "productivity"],
    icons: [
      {
        src: "/pwa-256.png",
        sizes: "256x256",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/pwa-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
