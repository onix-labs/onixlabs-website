import { defineConfig } from 'astro/config';
import { unified } from '@astrojs/markdown-remark';
import sitemap from '@astrojs/sitemap';
import type { SitemapItem } from '@astrojs/sitemap';
import rehypeExternalLinks from 'rehype-external-links';

import { site } from './src/config/site';
import { toCanonicalPath } from './src/config/to-canonical-path';
import { emitTrailingSlashPages } from './src/integrations/emit-trailing-slash-pages';
import { rehypeFocusableCodeBlocks } from './src/markdown/rehype-focusable-code-blocks';

// URLs keep the PascalCase, extension-less paths of the Blazor site (e.g. /Products/DotNet/Core).
// `build.format: 'file'` emits /Products/DotNet/Core.html, which GitHub Pages serves at the extension-less path
// without a trailing-slash redirect, so the canonical URL and the served URL are the same.
export default defineConfig({
    site: site.url,
    output: 'static',
    trailingSlash: 'ignore',
    build: {
        format: 'file',
    },
    vite: {
        build: {
            // Vite inlines small assets (including some font subsets) as data: URIs, which font-src 'self' blocks.
            assetsInlineLimit: 0,
        },
    },
    integrations: [
        sitemap({
            filter: (page: string): boolean => !page.endsWith('/404'),
            serialize: (item: SitemapItem): SitemapItem => ({ ...item, url: new URL(toCanonicalPath(new URL(item.url).pathname), site.url).href }),
        }),
        emitTrailingSlashPages(),
    ],
    markdown: {
        // Prism rather than Shiki: Shiki colours tokens with inline styles, which the hash-based CSP below blocks, while
        // Prism marks them with classes, coloured by the --code-* tokens in prose.css.
        syntaxHighlight: 'prism',
        processor: unified({
            rehypePlugins: [
                rehypeFocusableCodeBlocks,
                [rehypeExternalLinks, {
                    target: '_blank',
                    rel: ['noopener', 'noreferrer'],
                    content: {
                        type: 'element',
                        tagName: 'span',
                        properties: { className: ['visually-hidden'] },
                        children: [{ type: 'text', value: ' (opens in a new tab)' }],
                    },
                }],
            ],
        }),
    },
    security: {
        csp: {
            // Astro adds hashed script-src and style-src directives for every script and style it emits. frame-src is set
            // per page by BaseLayout, as Contact frames Cloudflare Turnstile.
            // frame-ancestors can't be set from a <meta> tag; GitHub Pages can't send headers (see MIGRATION.md).
            directives: [
                "default-src 'self'",
                "img-src 'self' data:",
                "font-src 'self'",
                "connect-src 'self'",
                "form-action https://formspree.io",
                "base-uri 'self'",
                "object-src 'none'",
                'upgrade-insecure-requests',
            ],
        },
    },
});
