// One screen's stacking order, and the turn it keeps time with.
export interface ScreenStack {
    readonly stack: Animation;
    readonly turn: Animation;
    readonly offsets: ReadonlyArray<number>;
    readonly duration: number;
}
