import type { Color, FocusHandle } from "gpui-kit"
import type { ScrollHandle } from "gpui-base"

export const themeKeys = [
  "background",
  "surface",
  "canvas",
  "chrome",
  "popover",
  "raised",
  "hover",
  "selected",
  "border",
  "input",
  "foreground",
  "muted",
  "dim",
  "accent",
  "accent_foreground",
  "solid",
  "solid_foreground",
  "selection",
  "working",
  "blocked",
  "done",
  "idle",
  "unknown",
  "ansi0",
  "ansi1",
  "ansi2",
  "ansi3",
  "ansi4",
  "ansi5",
  "ansi6",
  "ansi7",
  "ansi8",
  "ansi9",
  "ansi10",
  "ansi11",
  "ansi12",
  "ansi13",
  "ansi14",
  "ansi15"
] as const

export type ThemeKey = typeof themeKeys[number]

export type Theme = { readonly [K in ThemeKey]: Color }

export class Themed<out A> {
  readonly resolve: (theme: Theme) => A
  constructor(resolve: (theme: Theme) => A) {
    this.resolve = resolve
  }
}

export const themed = <A>(resolve: (theme: Theme) => A): Themed<A> => new Themed(resolve)

export const isThemed = (u: unknown): u is Themed<unknown> => u instanceof Themed

export interface ReplayEnv {
  readonly theme: Theme
  readonly focus: (name: string) => FocusHandle
  readonly scroll: (name: string) => ScrollHandle
}

export interface FocusName<out N extends string> {
  readonly "~focus": N
}

export interface ScrollName<out N extends string> {
  readonly "~scroll": N
}

export class FocusRef<out N extends string> {
  readonly name: N
  constructor(name: N) {
    this.name = name
  }
}

export class ScrollRef<out N extends string> {
  readonly name: N
  constructor(name: N) {
    this.name = name
  }
}

export const focusRef = <const N extends string>(name: N): FocusRef<N> => new FocusRef(name)

export const scrollRef = <const N extends string>(name: N): ScrollRef<N> => new ScrollRef(name)

export const resolveArg = (arg: unknown, env: ReplayEnv): unknown => {
  if (arg instanceof Themed) return arg.resolve(env.theme)
  if (arg instanceof FocusRef) return env.focus(arg.name)
  if (arg instanceof ScrollRef) return env.scroll(arg.name)
  return arg
}

export const themeEnv = (theme: Theme): ReplayEnv => ({
  theme,
  focus: (name) => {
    throw new Error(`effect-gpui: no focus handle named ${name}`)
  },
  scroll: (name) => {
    throw new Error(`effect-gpui: no scroll handle named ${name}`)
  }
})

const channels = (color: Color): ReadonlyArray<number> =>
  [1, 3, 5].map((start) => parseInt(color.slice(start, start + 2), 16))

const hexByte = (value: number): string => Math.round(value).toString(16).padStart(2, "0")

export const mix = (from: Color, to: Color, weight: number): Color => {
  const target = channels(to)
  return `#${channels(from).map((value, i) => hexByte(value * (1 - weight) + (target[i] ?? 0) * weight)).join("")}`
}
