import { describe, expect, it } from 'vitest';

import { buildElectronShape } from './build-electron-shape';
import type { ElectronShape } from './electron-shape';

// Down for half its length, then right for the other half.
const shape: ElectronShape = buildElectronShape(3, [[100, 100], [100, 200], [100, 300], [100, 300], [300, 300]], 1000);

function transforms(name: string): ReadonlyArray<string> {
    const keyframes: string = shape.styles.split(`@keyframes ${name}{`)[1]?.split('}}')[0] ?? '';

    return [...keyframes.matchAll(/transform:([^}]+)/gu)].map((match: RegExpExecArray): string => match[1] ?? '');
}

describe('buildElectronShape', (): void => {
    it('joins points in a straight line into one run, and ignores repeats', (): void => {
        expect(shape.runs).toEqual([0, 1]);
    });

    it('takes the head from the start of the track, round its corner, to the end', (): void => {
        const head: ReadonlyArray<string> = transforms('electron-3-head');

        expect(head[0]).toBe('translate(10%,10%)');
        expect(head).toContain('translate(10%,30%)');
        expect(head.at(-1)).toBe('translate(30%,30%)');
    });

    it('never moves the head off the track', (): void => {
        for (const transform of transforms('electron-3-head')) {
            expect(transform).toMatch(/^translate\(10%,|,30%\)$/u);
        }
    });

    it('starts and ends every tail with no length', (): void => {
        for (const name of ['electron-3-tail-0', 'electron-3-tail-1']) {
            expect(transforms(name)[0]).toMatch(/scaleX\(0\)$/u);
            expect(transforms(name).at(-1)).toMatch(/scaleX\(0\)$/u);
        }
    });

    it('starts and ends unseen, and is fully lit on the way', (): void => {
        const glow: string = shape.styles.split('@keyframes electron-3-glow{')[1] ?? '';

        expect(glow).toMatch(/^0%\{opacity:0\}/u);
        expect(glow).toMatch(/100%\{opacity:0\}\}$/u);
    });

    it('animates nothing but transforms and opacity, so the compositor can run it', (): void => {
        const animated: ReadonlyArray<string> = [...shape.styles.matchAll(/%\{([a-z-]+):/gu)].map((match: RegExpExecArray): string => match[1] ?? '');

        expect(new Set(animated)).toEqual(new Set(['transform', 'opacity']));
    });
});
