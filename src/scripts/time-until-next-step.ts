// How long a looping animation has until it passes the next of its keyframes, given where it is now. `offsets` are the
// keyframes' positions in the loop, from 0 to 1, in order; the first of the next loop follows the last of this one.
export function timeUntilNextStep(offsets: ReadonlyArray<number>, duration: number, currentTime: number): number {
    const position: number = ((currentTime % duration) + duration) % duration;
    const steps: ReadonlyArray<number> = offsets.map((offset: number): number => offset * duration);
    const next: number = steps.find((step: number): boolean => step > position) ?? duration + (steps[0] ?? 0);

    return next - position;
}
