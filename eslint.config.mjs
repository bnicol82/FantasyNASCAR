import next from "eslint-config-next/core-web-vitals";
import ts from "eslint-config-next/typescript";

const config = [
  ...next,
  ...ts,
  {
    rules: {
      // Driver photos are hot-linked from NASCAR's CDN; proxying them through the image optimizer is not wanted.
      "@next/next/no-img-element": "off",
    },
  },
  { ignores: [".next/**", "next-env.d.ts", "drizzle/**"] },
];

export default config;
