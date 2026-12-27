const RealDate = Date

export function moveClock(start: number) {
  const drift = start - RealDate.now()
  globalThis.Date = class extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(RealDate.now() + drift)
      else super(...(args as [number]))
    }

    static override now() {
      return RealDate.now() + drift
    }
  } as DateConstructor
}
