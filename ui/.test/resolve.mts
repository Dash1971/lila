import { existsSync, readFileSync } from 'node:fs';
import { registerHooks, type ResolveHookContext, type ResolveFnOutput } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

type NextResolve = (specifier: string, context?: Partial<ResolveHookContext>) => ResolveFnOutput;
const pkgRootCache = new Map<string, string | undefined>();

function findPkgRoot(parent: string): string | undefined {
  const start = dirname(fileURLToPath(parent));
  if (pkgRootCache.has(start)) return pkgRootCache.get(start);

  let dir = start;
  while (true) {
    const pkgJsonFile = join(dir, 'package.json');
    if (existsSync(pkgJsonFile)) {
      const { name } = JSON.parse(readFileSync(pkgJsonFile, 'utf8')) as { name?: string };
      const root = name ? dir : undefined;
      pkgRootCache.set(start, root);
      return root;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      pkgRootCache.set(start, undefined);
      return undefined;
    }
    dir = parent;
  }
}

export function resolve(
  specifier: string,
  context: ResolveHookContext,
  nextResolve: NextResolve,
): ResolveFnOutput {
  if (specifier.startsWith('@/')) {
    const root = findPkgRoot(context.parentURL ?? import.meta.url);
    if (root) {
      const file = join(root, 'src', specifier.slice(2));
      const match = [file, `${file}.ts`, `${file}.tsx`, `${file}.js`, join(file, 'index.ts')].find(existsSync);
      if (match) return nextResolve(pathToFileURL(match).href, context);
    }
  }
  if (specifier.startsWith('#/')) {
    return nextResolve(new URL(`./${specifier.slice(2)}.mts`, import.meta.url).href, context);
  }
  const isFileUrl = specifier.startsWith('file:');
  if (!isFileUrl && !specifier.startsWith('.')) {
    return nextResolve(specifier, context);
  }

  const pathSpecifier = specifier.replace(/[?#].*$/, '');
  const suffix = specifier.slice(pathSpecifier.length);
  const base = context.parentURL ? dirname(fileURLToPath(context.parentURL)) : process.cwd();
  const file = isFileUrl ? fileURLToPath(pathSpecifier) : join(base, pathSpecifier);

  const candidates = pathSpecifier.endsWith('.js')
    ? [`${file.slice(0, -3)}.ts`]
    : /\.(?:[cm]?js|tsx?)$/.test(pathSpecifier)
      ? []
      : [`${file}.ts`, `${file}.js`];
  const match = candidates.find(existsSync);

  return nextResolve(
    match ? `${isFileUrl ? pathToFileURL(match).href : match}${suffix}` : specifier,
    context,
  );
}

registerHooks({ resolve });
