import { copyFile, mkdir, readdir } from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { AstroIntegration } from 'astro';

// Pages the copy doesn't apply to: the home page is already an index, and 404.html is GitHub Pages' fallback.
const skippedFileNames: ReadonlyArray<string> = ['index.html', '404.html'];

async function findPages(directory: string): Promise<ReadonlyArray<string>> {
    const entries: ReadonlyArray<Dirent> = await readdir(directory, { withFileTypes: true });
    const pages: ReadonlyArray<ReadonlyArray<string>> = await Promise.all(entries.map(async (entry: Dirent): Promise<ReadonlyArray<string>> => {
        const entryPath: string = path.join(directory, entry.name);

        if (entry.isDirectory()) {
            return findPages(entryPath);
        }

        return entry.name.endsWith('.html') && !skippedFileNames.includes(entry.name) ? [entryPath] : [];
    }));

    return pages.flat();
}

// Copies each page (Products/Studio.html) to Products/Studio/index.html, so a link with a trailing slash finds the page
// rather than the 404: GitHub Pages can't redirect it, and X and other networks show no card for a link that 404s. The
// copy declares the same canonical URL, so search engines index the page once.
export function emitTrailingSlashPages(): AstroIntegration {
    return {
        name: 'emit-trailing-slash-pages',
        hooks: {
            'astro:build:done': async ({ dir }: { readonly dir: URL }): Promise<void> => {
                const pages: ReadonlyArray<string> = await findPages(fileURLToPath(dir));
                await Promise.all(pages.map(async (page: string): Promise<void> => {
                    const directory: string = page.slice(0, -'.html'.length);
                    await mkdir(directory, { recursive: true });
                    await copyFile(page, path.join(directory, 'index.html'));
                }));
            },
        },
    };
}
