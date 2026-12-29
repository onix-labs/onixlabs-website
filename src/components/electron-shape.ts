// The styles that carry an electron along one shape of track: a head, and a tail for each of the track's straight runs.
export interface ElectronShape {
    readonly id: number;
    readonly runs: ReadonlyArray<number>;
    readonly styles: string;
}
