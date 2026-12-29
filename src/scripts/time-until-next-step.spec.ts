import { describe, expect, it } from 'vitest';

import { timeUntilNextStep } from './time-until-next-step';

const offsets: ReadonlyArray<number> = [0, 0.25, 0.5];

describe('timeUntilNextStep', (): void => {
    it('waits for the next keyframe in the loop', (): void => {
        expect(timeUntilNextStep(offsets, 1000, 100)).toBe(150);
    });

    it('waits for the one after when it is exactly on a keyframe', (): void => {
        expect(timeUntilNextStep(offsets, 1000, 250)).toBe(250);
    });

    it('wraps to the start of the next loop after the last keyframe', (): void => {
        expect(timeUntilNextStep(offsets, 1000, 900)).toBe(100);
    });

    it('measures from within the current loop, however many have passed', (): void => {
        expect(timeUntilNextStep(offsets, 1000, 7100)).toBe(150);
    });

    it('measures from within the loop before the animation has begun', (): void => {
        expect(timeUntilNextStep(offsets, 1000, -900)).toBe(150);
    });
});
