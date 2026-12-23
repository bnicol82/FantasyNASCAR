import type { NextConfig } from "next";

const config: NextConfig = {
  serverExternalPackages: ["pg"],
  redirects: async () => [{ source: "/leagues/:id/starts", destination: "/leagues/:id/drivers/starts", permanent: true }],
};

export default config;
