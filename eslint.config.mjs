import nextConfig from "eslint-config-next";

const config = [
  {
    ignores: ["node_modules/**", ".next/**", "out/**", "drizzle/**", "next-env.d.ts"],
  },
  ...nextConfig,
];

export default config;
