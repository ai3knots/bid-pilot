/** Layer rules from the architecture plan, section 2. Run with `npm run deps:check`. */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment: "Circular dependencies make load order and tests fragile.",
      from: {},
      to: { circular: true },
    },
    {
      name: "controllers-and-routes-no-infra-data",
      severity: "error",
      comment: "Controllers and routes call services only. No database, Redis or queue access.",
      from: { path: "^src/modules/[^/]+/[^/]+\\.(controller|routes)\\.ts$" },
      to: { path: "^src/infra/(db|redis|queue)/" },
    },
    {
      name: "only-repositories-use-table-definitions",
      severity: "error",
      comment: "Drizzle table objects (*.schema.ts) are imported by repositories and schema files only. Use *.types.ts elsewhere.",
      from: { path: "^src/modules/[^/]+/[^/]+\\.(controller|routes|service)\\.ts$" },
      to: { path: "\\.schema\\.ts$" },
    },
    {
      name: "shared-is-a-leaf",
      severity: "error",
      comment: "src/shared imports nothing from modules or infra.",
      from: { path: "^src/shared/" },
      to: { path: "^src/(modules|infra)/" },
    },
    {
      name: "infra-does-not-know-modules",
      severity: "error",
      comment: "Infra exposes interfaces; modules depend on infra, never the reverse. The schema aggregator is the one exception.",
      from: { path: "^src/infra/", pathNot: "^src/infra/db/schema\\.ts$" },
      to: { path: "^src/modules/" },
    },
    {
      name: "modules-use-each-others-public-api-only",
      severity: "error",
      comment:
        "Code in a module may use another module only through its index.ts. Exempt: schema files (foreign keys) and repositories, which may join another module's *.schema.ts (see the next rule).",
      from: { path: "^src/modules/([^/]+)/", pathNot: ["\\.schema\\.ts$", "\\.repository\\.ts$"] },
      to: { path: "^src/modules/[^/]+/", pathNot: ["^src/modules/$1/", "^src/modules/[^/]+/index\\.ts$"] },
    },
    {
      name: "repositories-cross-modules-only-through-schemas",
      severity: "error",
      comment:
        "A repository may join another module's tables for a query, so it may import that module's *.schema.ts, but never its code (services, repositories, rules). Behaviour is reached through index.ts only.",
      from: { path: "^src/modules/([^/]+)/[^/]+\\.repository\\.ts$" },
      to: { path: "^src/modules/[^/]+/", pathNot: ["^src/modules/$1/", "\\.schema\\.ts$", "^src/modules/[^/]+/index\\.ts$"] },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.json" },
    // Source files import with ".js" extensions (NodeNext); dependency-cruiser maps them to the ".ts" files.
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default"],
      extensions: [".ts", ".js"],
    },
  },
};
