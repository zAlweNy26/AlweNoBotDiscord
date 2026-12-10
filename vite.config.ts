import { join } from "node:path"
import cloudflare from "@cloudflare/oxlint-config/vite-plus"
import { defineConfig } from "vite-plus"
import { voidPlugin } from "void"

const local = (path: string) => join(import.meta.dirname, path)

export default defineConfig({
  fmt: {
    printWidth: 120,
    semi: false,
    ignorePatterns: ["db/migrations/**", "docs/**", "*.md", "void.lock.json", ".vscode/**"],
  },
  lint: {
    extends: [cloudflare],
    env: cloudflare.env,
    ignorePatterns: [...cloudflare.ignorePatterns, "**/dist/**", "**/.void/**", "**/.wrangler/**", "**/.cloudflare/**"],
    options: { typeAware: true, typeCheck: true },
    // The repo's conventions (CLAUDE.md) predate the preset: inline type specifiers, T[], console.error, braceless ifs.
    rules: {
      "typescript/array-type": "off",
      "import/consistent-type-specifier-style": "off",
      curly: "off",
      "no-console": "off",
      "unicorn/numeric-separators-style": "off",
      eqeqeq: ["error", "always", { null: "ignore" }],
      // Baseline: pre-existing findings from adopting the preset, left for a follow-up cleanup.
      "typescript/no-unsafe-type-assertion": "off",
      "typescript/no-unnecessary-type-assertion": "off",
      "typescript/no-unsafe-return": "off",
      "typescript/use-unknown-in-catch-callback-variable": "off",
      "typescript/no-misused-spread": "off",
      "unicorn/prefer-single-call": "off",
      "unicorn/prefer-at": "off",
      "unicorn/prefer-string-replace-all": "off",
      "unicorn/prefer-set-has": "off",
      "quality/no-known-value-widening": "off",
      "quality/no-unknown-returns": "off",
      "quality/no-unsafe-dictionary-type": "off",
      "quality/no-conditional-empty-object-spread": "off",
      "quality/no-array-filter-map": "off",
      "no-useless-assignment": "off",
    },
    overrides: [
      {
        files: ["test/**"],
        rules: {
          "quality/no-chained-type-assertions": "off",
          "unicorn/consistent-function-scoping": "off",
        },
      },
      { files: ["test/discord-shim.ts"], rules: { "import/export": "off" } },
    ],
  },
  plugins: [voidPlugin()],
  // @discordjs/ws loads this optional native module lazily and tolerates its absence; the Worker never opens a client.
  build: { rolldownOptions: { external: ["zlib-sync"] } },
  test: {
    environment: "node",
    env: { TZ: "UTC" },
    include: ["test/**/*.test.ts"],
    server: { deps: { inline: ["void"] } },
    alias: [
      { find: /^discord\.js$/, replacement: local("test/discord-shim.ts") },
      { find: /^discord-api-types\/v10$/, replacement: local("node_modules/discord-api-types/v10.js") },
      { find: /^cloudflare:workers$/, replacement: local("test/fakes/cloudflare-workers.ts") },
    ],
  },
})
