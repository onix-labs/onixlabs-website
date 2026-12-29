import type { CircuitPoint } from './circuit-point';
import type { ElectronShape } from './electron-shape';

interface Run {
    readonly from: CircuitPoint;
    readonly length: number;
    readonly angle: number;
    readonly start: number;
    readonly end: number;
}

// An electron's cycle, as shares of it: it reaches the chip at the first, has faded by the second, and rests until the end.
const electronTravel: number = 0.76;
const electronArrival: number = 0.9;
const acceleration: number = 7;
const longestTail: number = 0.2;
const shortestTail: number = 0.008;
const sampleCount: number = 20;

// The tracks fade out towards the board's edge, between these shares of its half-width, and an electron fades in with them.
const fadeInner: number = 0.58;
const fadeOuter: number = 0.85;

// Once it has arrived it holds a moment before it fades.
const arrivalEasing: string = 'cubic-bezier(0.5, 0, 0.9, 0.6)';

function round(value: number): string {
    return String(Math.round(value * 1000) / 1000);
}

function clamp(value: number, least: number, most: number): number {
    return Math.min(Math.max(value, least), most);
}

// How far along the track the head is, as a share of its length: a crawl, then a rush into the chip, where it stops.
function headAt(time: number): number {
    return Math.min(time / electronTravel, 1) ** acceleration;
}

// How far along the tail's far end is. The tail stretches with the electron's speed, and draws in once it has arrived.
function tailAt(time: number): number {
    const travelled: number = Math.min(time / electronTravel, 1);
    const arrived: number = clamp((time - electronTravel) / (electronArrival - electronTravel), 0, 1);

    return Math.max(headAt(time) - (shortestTail + longestTail * travelled ** 5) * (1 - arrived), 0);
}

function isMove(point: CircuitPoint, index: number, points: ReadonlyArray<CircuitPoint>): boolean {
    const previous: CircuitPoint | undefined = points[index - 1];

    return point[0] !== previous?.[0] || point[1] !== previous[1];
}

// Whether a point is an end of the track or where it turns, rather than part of the way along a straight run.
function isCorner(point: CircuitPoint, index: number, points: ReadonlyArray<CircuitPoint>): boolean {
    const previous: CircuitPoint | undefined = points[index - 1];
    const next: CircuitPoint | undefined = points[index + 1];

    return previous === undefined || next === undefined
        || (point[0] - previous[0]) * (next[1] - point[1]) !== (point[1] - previous[1]) * (next[0] - point[0]);
}

// The straight runs between a track's corners.
function toRuns(track: ReadonlyArray<CircuitPoint>): ReadonlyArray<Run> {
    const points: ReadonlyArray<CircuitPoint> = track.filter(isMove).filter(isCorner);
    const pairs: ReadonlyArray<readonly [CircuitPoint, CircuitPoint]> = points.slice(1)
        .map((to: CircuitPoint, index: number): readonly [CircuitPoint, CircuitPoint] => [points[index] ?? to, to]);
    const lengthOf: (pair: readonly [CircuitPoint, CircuitPoint]) => number = ([from, to]: readonly [CircuitPoint, CircuitPoint]): number =>
        Math.hypot(to[0] - from[0], to[1] - from[1]);
    const total: number = pairs.reduce((sum: number, pair: readonly [CircuitPoint, CircuitPoint]): number => sum + lengthOf(pair), 0);
    let covered: number = 0;

    return pairs.map((pair: readonly [CircuitPoint, CircuitPoint]): Run => {
        const [from, to]: readonly [CircuitPoint, CircuitPoint] = pair;
        const start: number = covered / total;
        covered += lengthOf(pair);

        return { from, length: lengthOf(pair), angle: Math.atan2(to[1] - from[1], to[0] - from[0]), start, end: covered / total };
    });
}

// When a position that only grows first passes a distance, by bisection.
function timeOf(positionAt: (time: number) => number, distance: number): number {
    let before: number = 0;
    let after: number = 1;

    for (let round: number = 0; round < 30; round += 1) {
        const middle: number = (before + after) / 2;

        if (positionAt(middle) > distance) {
            after = middle;
        } else {
            before = middle;
        }
    }

    return after;
}

// Even samples of the journey, finer towards the end where it's fastest, and the moments the head and tail turn a corner:
// the browser draws a straight line between keyframes, so a corner between two would be cut.
function sampleTimes(runs: ReadonlyArray<Run>): ReadonlyArray<number> {
    const travel: ReadonlyArray<number> = [...Array(sampleCount + 1).keys()].map((index: number): number =>
        (1 - (1 - index / sampleCount) ** 2) * electronTravel);
    const corners: ReadonlyArray<number> = runs.flatMap((run: Run): ReadonlyArray<number> => [timeOf(headAt, run.start), timeOf(tailAt, run.start)]);

    return [...travel, ...corners, electronArrival, 1].toSorted((left: number, right: number): number => left - right);
}

// Keyframes, leaving out any in the middle of a stretch where nothing changes.
function toKeyframes(name: string, times: ReadonlyArray<number>, declarationsAt: (time: number) => string): string {
    const frames: ReadonlyArray<string> = times
        .filter((time: number, index: number): boolean => {
            const declarations: string = declarationsAt(time);
            const previous: number | undefined = times[index - 1];
            const next: number | undefined = times[index + 1];

            return previous === undefined || next === undefined || declarationsAt(previous) !== declarations || declarationsAt(next) !== declarations;
        })
        .map((time: number): string => `${round(time * 100)}%{${declarationsAt(time)}}`);

    return `@keyframes ${name}{${frames.join('')}}`;
}

// Builds the styles that move an electron along a track, on a board `size` units across. Everything that moves is a
// transform, in percentages of the element's own size, or an opacity, so the browser can run it all on the compositor: the
// head is moved from corner to corner, and the tail is a bar in each straight run, slid and stretched to cover the part the
// electron has just passed. Each piece fades itself, because fading them as a group, or masking the board, would have the
// graphics card draw every electron twice.
export function buildElectronShape(id: number, points: ReadonlyArray<CircuitPoint>, size: number): ElectronShape {
    const runs: ReadonlyArray<Run> = toRuns(points);
    const times: ReadonlyArray<number> = sampleTimes(runs);
    const share: (length: number) => string = (length: number): string => round(length / size * 100);

    const headPosition: (time: number) => CircuitPoint = (time: number): CircuitPoint => {
        const distance: number = headAt(time);
        const run: Run | undefined = runs.find((candidate: Run): boolean => distance <= candidate.end) ?? runs.at(-1);

        if (run === undefined) {
            return [0, 0];
        }

        const along: number = (distance - run.start) / (run.end - run.start) * run.length;

        return [run.from[0] + Math.cos(run.angle) * along, run.from[1] + Math.sin(run.angle) * along];
    };
    const headTransform: (time: number) => string = (time: number): string => {
        const [x, y]: CircuitPoint = headPosition(time);

        return `transform:translate(${share(x)}%,${share(y)}%)`;
    };
    const glow: (time: number) => string = (time: number): string => {
        const [x, y]: CircuitPoint = headPosition(time);
        const outward: number = Math.hypot(x - size / 2, y - size / 2) / (size / 2);
        const brightness: number = Math.min(time / (electronTravel * 0.9), 1) ** 3.6;
        const shown: number = time < electronArrival ? brightness * clamp((fadeOuter - outward) / (fadeOuter - fadeInner), 0, 1) : 0;

        return `opacity:${round(shown)}${time === electronTravel ? `;animation-timing-function:${arrivalEasing}` : ''}`;
    };
    const tailTransform: (run: Run, time: number) => string = (run: Run, time: number): string => {
        const within: (position: number) => number = (position: number): number => (clamp(position, run.start, run.end) - run.start) / (run.end - run.start);
        const start: number = within(tailAt(time));

        return `transform:translateX(${round(start * 100)}%) scaleX(${round(within(headAt(time)) - start)})`;
    };

    const glowName: string = `electron-${String(id)}-glow`;
    const styles: ReadonlyArray<string> = runs.flatMap((run: Run, index: number): ReadonlyArray<string> => {
        const name: string = `electron-${String(id)}-tail-${String(index)}`;
        const selector: string = `.electron-shape-${String(id)} .electron-run-${String(index)}`;

        return [
            `${selector}{left:${share(run.from[0])}%;top:${share(run.from[1])}%;width:${share(run.length)}%;transform:translateY(-50%) rotate(${round(run.angle)}rad)}`,
            `${selector} .electron-tail{animation-name:${name},${glowName}}`,
            toKeyframes(name, times, (time: number): string => tailTransform(run, time)),
        ];
    });

    return {
        id,
        runs: [...runs.keys()],
        styles: [
            ...styles,
            `.electron-shape-${String(id)} .electron-head{animation-name:electron-${String(id)}-head,${glowName}}`,
            toKeyframes(`electron-${String(id)}-head`, times, headTransform),
            toKeyframes(glowName, times, glow),
        ].join(''),
    };
}
