import type { NextConfig } from "next";
const nextConfig: NextConfig = { outputFileTracingIncludes: { "/api/mcp": ["./widget/**/*"] } };
export default nextConfig;
