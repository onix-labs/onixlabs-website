import type { ScreenStack } from './screen-stack';
import { timeUntilNextStep } from './time-until-next-step';

// The Studio showcases (StudioHero, StudioProductHero) change their screens' z-index as they swap. Only the main thread can
// animate that, and Chrome redraws the page on every frame while such an animation runs, even though the order changes once
// every five seconds. So each stacking animation is paused and moved on to its turn's time at each swap, and the page is at
// rest in between. Without this script they run by themselves and look the same. A turn that's being held (see
// hold-first-showcase-turn.ts) only makes this look again sooner than it needs to, because its time stands still.
const turnNames: ReadonlyMap<string, string> = new Map<string, string>([['showcase-stack', 'showcase'], ['dissolve-stack', 'dissolve']]);

export function stepScreenStacks(): void {
    const animations: ReadonlyArray<CSSAnimation> = document.getAnimations()
        .filter((animation: Animation): animation is CSSAnimation => animation instanceof CSSAnimation);
    const stacks: ReadonlyArray<ScreenStack> = animations.flatMap((animation: CSSAnimation): ReadonlyArray<ScreenStack> => toStack(animation, animations));

    if (stacks.length === 0) {
        return;
    }

    stacks.forEach(({ stack }: ScreenStack): void => {
        stack.pause();
    });
    step(stacks);
}

function toStack(stack: CSSAnimation, animations: ReadonlyArray<CSSAnimation>): ReadonlyArray<ScreenStack> {
    const effect: AnimationEffect | null = stack.effect;
    const turnName: string | undefined = turnNames.get(stack.animationName);

    if (turnName === undefined || !(effect instanceof KeyframeEffect)) {
        return [];
    }

    const turn: CSSAnimation | undefined = animations.find((animation: CSSAnimation): boolean =>
        animation.animationName === turnName && animation.effect instanceof KeyframeEffect && animation.effect.target === effect.target);
    const offsets: ReadonlyArray<number> = effect.getKeyframes().map((keyframe: ComputedKeyframe): number => keyframe.computedOffset);

    return turn === undefined ? [] : [{ stack, turn, offsets, duration: Number(effect.getComputedTiming().duration) }];
}

function step(stacks: ReadonlyArray<ScreenStack>): void {
    const waits: ReadonlyArray<number> = stacks.map(({ stack, turn, offsets, duration }: ScreenStack): number => {
        const currentTime: number = Number(turn.currentTime ?? 0);
        stack.currentTime = currentTime;

        // An animation's own time includes its delay, which a turn's keyframes don't.
        return timeUntilNextStep(offsets, duration, currentTime - (turn.effect?.getComputedTiming().delay ?? 0));
    });

    setTimeout((): void => {
        step(stacks);
    }, Math.min(...waits));
}
