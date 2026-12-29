import type { Locator, Route } from '@playwright/test';

import type { Advert } from './support/advert';
import type { TestArguments } from './support/test-arguments';
import { expect, test } from './support/test';

test('the theme switch toggles dark mode and is keyboard operable', async ({ page }: TestArguments): Promise<void> => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/');
    const html: Locator = page.locator('html');
    const toggle: Locator = page.getByRole('switch', { name: 'Dark mode' });

    await expect(html).toHaveAttribute('data-theme', 'light');
    await expect(toggle).toHaveAttribute('aria-checked', 'false');

    await toggle.focus();
    await page.keyboard.press('Enter');

    await expect(html).toHaveAttribute('data-theme', 'dark');
    await expect(toggle).toHaveAttribute('aria-checked', 'true');

    await page.goto('/Products');

    await expect(html).toHaveAttribute('data-theme', 'dark');
});

test('the skip link moves focus to the main content', async ({ page, isMobile }: TestArguments): Promise<void> => {
    test.skip(isMobile, 'Keyboard navigation is a desktop concern.');
    await page.goto('/Products');

    await page.keyboard.press('Tab');
    const skipLink: Locator = page.getByRole('link', { name: 'Skip to main content' });
    await expect(skipLink).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(page.locator('main')).toBeFocused();
});

test('the mobile menu opens and closes', async ({ page, isMobile }: TestArguments): Promise<void> => {
    test.skip(!isMobile, 'The menu is only collapsed on small screens.');
    await page.goto('/');
    const toggler: Locator = page.getByRole('button', { name: 'Toggle navigation' });
    const documentation: Locator = page.getByRole('navigation', { name: 'Mobile' }).getByRole('link', { name: 'Documentation' });

    await expect(page.getByRole('navigation', { name: 'Main' })).toBeHidden();
    await expect(documentation).toBeHidden();
    await toggler.click();

    await expect(documentation).toBeVisible();
    await page.keyboard.press('Escape');

    await expect(documentation).toBeHidden();
});

test('the current page is marked in the navigation', async ({ page, isMobile }: TestArguments): Promise<void> => {
    test.skip(isMobile, 'Covered on desktop.');
    await page.goto('/Products/Kotlin/Core');

    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Products' })).toHaveAttribute('aria-current', 'page');
});

test('the contact form is prefilled from ?reason=', async ({ page }: TestArguments): Promise<void> => {
    await page.goto('/Contact?reason=aero-demo');

    await expect(page.getByLabel('Reason', { exact: true })).toHaveValue('ONIXLabs Aero');
    await expect(page.getByLabel('Message', { exact: true })).toHaveValue("Hello. I'd like to see Aero in action.");
});

test('the contact form posts to Formspree', async ({ page }: TestArguments): Promise<void> => {
    await page.goto('/Contact');

    await expect(page.locator('form')).toHaveAttribute('action', 'https://formspree.io/f/xwpqpeay');
    await expect(page.locator('form')).toHaveAttribute('method', 'post');
});

test('the contact form runs the bot check only once a visitor starts filling it in', async ({ page }: TestArguments): Promise<void> => {
    await page.goto('/Contact');

    await expect(page.locator('script[src^="https://challenges.cloudflare.com/"]')).toHaveCount(0);
    await page.getByLabel('Name', { exact: true }).fill('Ada');

    await expect(page.locator('form input[name="cf-turnstile-response"]')).toHaveValue('fake-token');
});

test('the contact form waits for the bot check, then sends', async ({ page }: TestArguments): Promise<void> => {
    let posted: string | undefined;
    await page.route('https://formspree.io/**', async (route: Route): Promise<void> => {
        posted = route.request().postData() ?? undefined;
        await route.fulfill({ status: 200, body: 'Thanks', contentType: 'text/plain' });
    });
    await page.goto('/Contact');

    await page.getByLabel('Name', { exact: true }).fill('Ada');
    await page.getByLabel('Email address', { exact: true }).fill('ada@example.com');
    await page.getByLabel('Message', { exact: true }).fill('Hello.');
    await page.getByRole('button', { name: 'Send message' }).click();

    await expect.poll((): string | undefined => posted).toContain('cf-turnstile-response=fake-token');
});

test('an article in a series offers its next part first', async ({ page }: TestArguments): Promise<void> => {
    await page.goto('/Documentation/Corda/Flow-Design-Guidelines-2');
    const keepReading: Locator = page.getByRole('region', { name: 'More from Corda' });

    await expect(keepReading.getByRole('listitem').first().getByRole('link')).toHaveAttribute('href', '/Documentation/Corda/Flow-Design-Guidelines-3');
    await expect(page.getByRole('link', { name: 'Corda', exact: true })).toHaveAttribute('href', '/Documentation/#corda');
});

const adverts: ReadonlyArray<Advert> = [
    { article: '/Documentation/DotNet/Equality-And-Value-Semantics', name: 'Products for .NET Built for Precision', href: '/Products/DotNet' },
    { article: '/Documentation/Corda/Flow-Design-Guidelines-1', name: 'Corda Core CorDapps without the boilerplate', href: '/Products/Corda/Core' },
    { article: '/Documentation/Studio/Introduction-To-Studio', name: 'ONIXLabs Studio Every tool in one window', href: '/Products/Studio' },
];

for (const advert of adverts) {
    test(`${advert.article} advertises ${advert.href} before its further reading`, async ({ page }: TestArguments): Promise<void> => {
        await page.goto(advert.article);

        await expect(page.getByRole('region', { name: advert.name }).getByRole('link')).toHaveAttribute('href', advert.href);
        await expect(page.locator('.advert + section')).toHaveAccessibleName(/^More from /);
        await page.getByRole('region', { name: advert.name }).getByRole('link').click();
        await expect(page).toHaveURL(new RegExp(`${advert.href}$`));
    });
}

test('an article that names no advert has none', async ({ page }: TestArguments): Promise<void> => {
    await page.goto('/Documentation/ONIXPlayer/Introduction-To-ONIXPlayer');

    await expect(page.locator('.advert')).toHaveCount(0);
});

test('a team tile opens the profile from its photo, and its social links open their own', async ({ page }: TestArguments): Promise<void> => {
    await page.goto('/About');
    const tile: Locator = page.locator('.team-tile').first();
    const gitHub: Locator = tile.getByRole('link', { name: /on GitHub/u });

    // A trial click fails if anything, such as the profile link, would take the click instead.
    await gitHub.click({ trial: true });
    await expect(gitHub).toHaveAttribute('href', /^https:\/\/github\.com\//u);

    // The profile link lies over the photo, so the click goes to the place rather than to the image.
    await tile.click({ position: { x: 60, y: 60 } });

    await expect(page).toHaveURL(/\/Contributors\/[A-Za-z-]+$/u);
});
