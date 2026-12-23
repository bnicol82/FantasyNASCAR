import type { NextConfig } from "next";

const config: NextConfig = {
  serverExternalPackages: ["pg"],
  // Read from disk to draw recap pictures, which can happen from any league page or the hourly job.
  outputFileTracingIncludes: { "/**": ["./assets/fonts/*.woff", "./public/logo.png"] },
  redirects: async () => [{ source: "/leagues/:id/starts", destination: "/leagues/:id/drivers/starts", permanent: true }],
};

export default config;
