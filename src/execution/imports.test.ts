import { assertEquals, assertRejects } from "@std/assert";
import { importHosts, trustedImports } from "./imports.ts";
import { execute as executeInWorker } from "./worker/executor.ts";
import { execute as executeInProcess } from "./process/executor.ts";

const DEFAULT_HOSTS = [
  "deno.land",
  "jsr.io",
  "esm.sh",
  "cdn.jsdelivr.net",
  "raw.githubusercontent.com",
  "gist.githubusercontent.com",
];

Deno.test("import hosts - Deno's default hosts when nothing is added", () => {
  const hosts = importHosts(undefined);

  assertEquals(hosts, DEFAULT_HOSTS);
});

Deno.test("import hosts - adds the configured hosts to the defaults", () => {
  const hosts = importHosts(" registry:8090 , localhost:8085,");

  assertEquals(hosts, [...DEFAULT_HOSTS, "registry:8090", "localhost:8085"]);
});

// Serves a module that imports a sibling, like a Package Registry does.
function serveModules(): {
  url: string;
  host: string;
  close: () => Promise<void>;
} {
  const files: Record<string, string> = {
    "/pkg/1/node.js": "export const answer = 42;",
    "/pkg/1/n/script.js":
      'import { answer } from "../node.js"; export function run() { return answer; }',
  };
  const server = Deno.serve({ port: 0, onListen: () => {} }, (req) => {
    const body = files[new URL(req.url).pathname];
    return body
      ? new Response(body, {
        headers: { "content-type": "application/javascript" },
      })
      : new Response("not found", { status: 404 });
  });
  const host = `localhost:${server.addr.port}`;
  return {
    url: `http://${host}/pkg/1/n/script.js`,
    host,
    close: () => server.shutdown(),
  };
}

for (
  const [isolation, execute] of [
    ["worker", executeInWorker],
    ["process", executeInProcess],
  ] as const
) {
  Deno.test(`${isolation} isolation - loads a script from an added import host`, async () => {
    const modules = serveModules();
    Deno.env.set("ALLOW_IMPORT_HOSTS", modules.host);

    try {
      const result = await execute({
        script: modules.url,
        fn: "run",
        payload: {},
      });

      assertEquals(result.result, 42);
    } finally {
      Deno.env.delete("ALLOW_IMPORT_HOSTS");
      await modules.close();
    }
  });

  Deno.test(`${isolation} isolation - refuses a script from a host that isn't added`, async () => {
    const modules = serveModules();

    try {
      await assertRejects(
        () => execute({ script: modules.url, fn: "run", payload: {} }),
        Error,
        "import access",
      );
    } finally {
      await modules.close();
    }
  });
}

Deno.test("trusted imports - import-map names and configured hosts only", () => {
  // built from parts: the repository's import check reads remote imports
  const registry = "http://" + "registry:8085";
  const esm = "https://" + "esm.sh";
  const gist = "https://" + "gist.githubusercontent.com";
  const script = `
    import { next, download } from '${registry}/core/2/node.js';
    import sharp from "sharp";
    import "${registry}/core/2/side-effect.js";
    export { helper } from "${registry}/utils/1/helper.js";
    import { load } from "${esm}/some-package";
    import gistModule from "${gist}/u/x/raw/m.js";
    import lodash from "npm:lodash";
    import { assert } from "jsr:@std/assert";
    import local from "./local.js";
    import sharp2 from "sharp";
    import {
      first,
      second,
    } from "${registry}/multi/1/line.js";
    export const mode = "fast";
    const text = "import x from 'sharp'";
    export function run() {}
  `;

  const trusted = trustedImports(script, ["registry:8085"]);

  assertEquals(trusted, [
    `${registry}/core/2/node.js`,
    "sharp",
    `${registry}/core/2/side-effect.js`,
    `${registry}/utils/1/helper.js`,
    `${registry}/multi/1/line.js`,
  ]);
});

Deno.test("trusted imports - a huge script is read in linear time", () => {
  const lines = [
    "import " + " ".repeat(100_000),
    "import " + "a ".repeat(900) + "x",
    ...Array.from({ length: 20_000 }, () => "export " + "a ".repeat(500)),
  ];

  const started = performance.now();
  const trusted = trustedImports(lines.join("\n"), ["registry:8085"]);
  const elapsed = performance.now() - started;

  assertEquals(trusted, []);
  assertEquals(elapsed < 2000, true, `took ${elapsed}ms`);
});

Deno.test("trusted imports - a script given as a URL has none", () => {
  const trusted = trustedImports("http://registry:8085/pkg/1/node.js", [
    "registry:8085",
  ]);

  assertEquals(trusted, []);
});
