import { createRequire } from "node:module";
import { dirname } from "node:path";
import { Router } from "express";

/** The only files of swagger-ui-dist that are served. Nothing else in the package (maps, demo pages) is reachable. */
const ASSETS = new Set(["swagger-ui.css", "swagger-ui-bundle.js", "favicon-32x32.png"]);

const swaggerRoot = dirname(createRequire(import.meta.url).resolve("swagger-ui-dist/package.json"));

/**
 * Swagger UI and the OpenAPI document, served from this process (nothing is loaded from a CDN, and the default
 * Content-Security-Policy stays as it is: the page uses only same-origin scripts). Mount it at "/docs":
 *   GET /docs               the page
 *   GET /docs/openapi.json  the document
 * `servers` is filled in per request so "Try it out" calls the same origin and prefix it was loaded from.
 */
export function docsRoutes(document: Record<string, unknown>): Router {
  const router = Router();

  router.get("/openapi.json", (req, res) => {
    const server = req.baseUrl.replace(/\/docs$/, "") || "/";
    res.json({ ...document, servers: [{ url: server }] });
  });

  router.get("/assets/:file", (req, res, next) => {
    const file = req.params["file"];
    if (typeof file !== "string" || !ASSETS.has(file)) {
      next();
      return;
    }
    res.sendFile(file, { root: swaggerRoot, maxAge: "1h" });
  });

  // An external script, not an inline one: the Content-Security-Policy forbids inline scripts.
  router.get("/init.js", (req, res) => {
    const spec = `${req.baseUrl}/openapi.json`;
    res.type("application/javascript").send(
      `window.onload = function () {
  window.ui = SwaggerUIBundle({
    url: ${JSON.stringify(spec)},
    dom_id: "#swagger-ui",
    deepLinking: true,
    tryItOutEnabled: true,
    persistAuthorization: false,
    docExpansion: "list",
    operationsSorter: "alpha",
    tagsSorter: "alpha",
  });
};
`,
    );
  });

  router.get("/", (req, res) => {
    const base = req.baseUrl;
    res.type("html").send(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>BidPilot API</title>
<link rel="icon" type="image/png" href="${base}/assets/favicon-32x32.png">
<link rel="stylesheet" href="${base}/assets/swagger-ui.css">
</head>
<body>
<div id="swagger-ui"></div>
<script src="${base}/assets/swagger-ui-bundle.js"></script>
<script src="${base}/init.js"></script>
</body>
</html>
`);
  });

  return router;
}
