import type { CircuitPoint } from './circuit-point';

// One track on the circuit board, from its outer end into the chip, and the electron that runs along it, if any.
export interface CircuitTrack {
    readonly id: string;
    readonly points: ReadonlyArray<CircuitPoint>;
    readonly path: string;
    readonly tone: 'blue' | 'violet' | 'rose';
    readonly electron: boolean;
    // The track it's a copy of, on the top side: turned by this many quarters, after mirroring if so.
    readonly shape: number;
    readonly turns: number;
    readonly mirrored: boolean;
    readonly duration: number;
    readonly begin: number;
}
