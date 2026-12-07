// Hosts node scripts may import modules from. Deno's own default list
// (deno.land, jsr, esm.sh, jsDelivr, GitHub raw) is replaced, not extended,
// by --allow-import, so it is repeated here before the configured hosts —
// e.g. Piper's internal Package Registry.
export const DEFAULT_IMPORT_HOSTS = [
  "deno.land",
  "jsr.io",
  "esm.sh",
  "cdn.jsdelivr.net",
  "raw.githubusercontent.com",
  "gist.githubusercontent.com",
];

export function importHosts(
  extra: string | undefined = Deno.env.get("ALLOW_IMPORT_HOSTS"),
): string[] {
  return [...DEFAULT_IMPORT_HOSTS, ...configuredImportHosts(extra)];
}

/**
 * The hosts added by ALLOW_IMPORT_HOSTS: the service's own infrastructure,
 * such as Piper's Package Registry, as opposed to the public default hosts.
 */
export function configuredImportHosts(
  extra: string | undefined = Deno.env.get("ALLOW_IMPORT_HOSTS"),
): string[] {
  return (extra ?? "")
    .split(",")
    .map((host) => host.trim())
    .filter((host) => host.length > 0);
}

// A line that starts a static import or re-export and names its module:
// `import x from "s"`, `import { a } from 's'`, `import "s"`,
// `export * from "s"`, or the `} from "s"` that ends a multi-line one. Read a
// line at a time and unambiguous (no two parts can match the same space), so
// its time grows with the line, never faster: it runs in the service's own
// thread, before the script's timeout starts.
const STATIC_IMPORT =
  /^\s*(?:(?:import|export)(?:[^'";]*\sfrom)?|\}\s*from)\s*(["'])([^"']+)\1/;
// longer lines are not imports anyone writes; they are left to the script
const MAX_IMPORT_LINE = 2000;

/**
 * The modules a run may load before its timeout starts: the static imports of
 * a source script that come from the service's own infrastructure, either an
 * import-map name (such as `sharp`) or a URL on a configured host (the
 * Package Registry). Their loading is the service's work. Everything else,
 * the script itself, `npm:` and `jsr:` packages and modules on public hosts,
 * runs code someone else controls, so it counts against the script's own
 * timeout. A script given as a URL has no imports to read before it loads.
 */
export function trustedImports(
  script: string,
  trustedHosts: string[] = configuredImportHosts(),
): string[] {
  if (/^(https?|file):\/\//.test(script)) {
    return [];
  }
  const specifiers = new Set<string>();
  for (const line of script.split("\n")) {
    if (line.length > MAX_IMPORT_LINE) continue;
    const specifier = STATIC_IMPORT.exec(line)?.[2];
    if (specifier && isTrusted(specifier, trustedHosts)) {
      specifiers.add(specifier);
    }
  }
  return [...specifiers];
}

function isTrusted(specifier: string, trustedHosts: string[]): boolean {
  // an import-map name: no scheme, not a path
  if (!specifier.includes(":") && !/^[./]/.test(specifier)) {
    return true;
  }
  try {
    const url = new URL(specifier);
    return (url.protocol === "http:" || url.protocol === "https:") &&
      trustedHosts.includes(url.host);
  } catch {
    return false;
  }
}
