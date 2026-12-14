import path from "node:path";
import { fileURLToPath } from "node:url";
import { FlatCompat } from "@eslint/eslintrc";
import { EE_IMPORT_ALLOWED_GLOBS } from "./editions.config.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  { ignores: [".next/**", "dist/**", "node_modules/**", "compute-agent/**", "next-env.d.ts", "src/integrations/supabase/previewAuthStorage.ts"] },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-empty-object-type": "off",
      "@typescript-eslint/no-unused-vars": "off",
      "react/no-unescaped-entities": "off",
      "@next/next/no-img-element": "off",
      "react-hooks/exhaustive-deps": "off",
    },
  },
  {
    // Open-core boundary: Community (AGPL) code must never import closed Cloud code.
    // See editions.config.mjs and docs/EDITIONS.md.
    files: ["src/**/*.{ts,tsx,js,jsx}"],
    ignores: EE_IMPORT_ALLOWED_GLOBS,
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/ee", "@/ee/*", "**/ee/*"],
              message: "Community code cannot import ChainRivals Cloud (src/ee) code. Use src/lib/edition.ts instead.",
            },
          ],
        },
      ],
    },
  },
];

export default eslintConfig;
