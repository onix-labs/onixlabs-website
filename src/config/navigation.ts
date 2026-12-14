import type { NavigationItem } from './navigation-item';

export const navigation: ReadonlyArray<NavigationItem> = [
    { label: 'Home', path: '/', exact: true },
    { label: 'Products', path: '/Products', exact: false },
    { label: 'Consulting', path: '/Consulting', exact: false },
    { label: 'Documentation', path: '/Documentation', exact: false },
    // The tools are their own site, whose header shows this navigation with Tools in the same place.
    { label: 'Tools', path: 'https://tools.onixlabs.io/', exact: true },
    { label: 'About', path: '/About', exact: false },
    { label: 'Contact', path: '/Contact', exact: false },
];
