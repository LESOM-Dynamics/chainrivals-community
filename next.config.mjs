/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Sandbox SDKs talk to their APIs over native modules / websockets; keep them out of the bundle.
  serverExternalPackages: ["@vercel/sandbox", "e2b", "@daytonaio/sdk"],
  // Self-hosting: `NEXT_OUTPUT=standalone` produces .next/standalone for the Docker image.
  ...(process.env.NEXT_OUTPUT === "standalone" ? { output: "standalone" } : {}),
  ...(process.env.STATIC_EXPORT ? { output: "export", distDir: "dist", images: { unoptimized: true } } : {}),
  webpack: (config, { webpack }) => {
    config.plugins.push(
      new webpack.IgnorePlugin({
        resourceRegExp: /^(@x402\/.*|accounts|@react-native-async-storage\/async-storage|pino-pretty)$/,
      })
    );
    return config;
  },
};

export default nextConfig;
