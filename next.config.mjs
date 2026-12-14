import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Sandbox SDKs talk to their APIs over native modules / websockets; keep them out of the bundle.
  serverExternalPackages: ["@vercel/sandbox", "e2b", "@daytonaio/sdk"],
  // Self-hosting: `NEXT_OUTPUT=standalone` produces .next/standalone for the Docker image.
  ...(process.env.NEXT_OUTPUT === "standalone" ? { output: "standalone" } : {}),
  ...(process.env.STATIC_EXPORT ? { output: "export", distDir: "dist", images: { unoptimized: true } } : {}),
  webpack: (config, { webpack }) => {
    // `@edition/*`: ChainRivals Cloud's implementation when src/ee exists, else the Community one.
    config.resolve.alias["@edition"] = [path.join(here, "src/ee/edition-hooks"), path.join(here, "src/lib/edition-hooks")];
    config.plugins.push(
      new webpack.IgnorePlugin({
        resourceRegExp: /^(@x402\/.*|accounts|@react-native-async-storage\/async-storage|pino-pretty)$/,
      })
    );
    return config;
  },
};

export default nextConfig;
