import path from "node:path";
import { createServer, type Connect, type Plugin, type ViteDevServer } from "vite";

/*
  Local-only: serve ../api/*.ts (the same handlers Vercel runs) from the Vite dev server, so the admin
  page and AI proxy can be tested end to end on a laptop and in CI. Enabled with LOCAL_API=1.
  Not part of the production build.
*/
export function localApi(): Plugin {
  return {
    name: "sensetwin-local-api",
    configureServer(server) {
      server.middlewares.use(apiMiddleware(() => server));
    },
    // `vite preview` serves the production build; we start a small loader server just to run the API files.
    async configurePreviewServer(preview) {
      const loader = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, appType: "custom", logLevel: "error" });
      preview.middlewares.use(apiMiddleware(() => loader));
      preview.httpServer?.on("close", () => loader.close());
    },
  };
}

function apiMiddleware(getServer: () => ViteDevServer): Connect.NextHandleFunction {
  return async (req, res, next) => {
        const server = getServer();
        const m = req.url?.match(/^\/api\/([a-z-]+)(?:\?.*)?$/);
        if (!m) return next();
        try {
          const mod = await server.ssrLoadModule(path.resolve(import.meta.dirname, "../api", `${m[1]}.ts`));
          const handler = mod[req.method ?? "GET"];
          if (typeof handler !== "function") {
            res.statusCode = 405;
            return res.end();
          }
          const chunks: Buffer[] = [];
          for await (const c of req) chunks.push(c as Buffer);
          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
          headers.set("x-forwarded-for", req.socket.remoteAddress ?? "127.0.0.1");
          const request = new Request(`http://${req.headers.host}${req.url}`, {
            method: req.method,
            headers,
            body: ["GET", "HEAD"].includes(req.method ?? "GET") ? undefined : Buffer.concat(chunks),
          });
          const response: Response = await handler(request);
          res.statusCode = response.status;
          response.headers.forEach((v, k) => {
            if (k !== "set-cookie") res.setHeader(k, v);
          });
          const cookies = response.headers.getSetCookie();
          if (cookies.length) res.setHeader("set-cookie", cookies);
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch (e) {
          server.ssrFixStacktrace(e as Error);
          next(e);
        }
  };
}
