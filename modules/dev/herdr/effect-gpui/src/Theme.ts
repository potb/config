import type { Color } from "gpui-kit"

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

export const resolveArg = (arg: unknown, theme: Theme): unknown => isThemed(arg) ? arg.resolve(theme) : arg

const channels = (color: Color): ReadonlyArray<number> =>
  [1, 3, 5].map((start) => parseInt(color.slice(start, start + 2), 16))

const hexByte = (value: number): string => Math.round(value).toString(16).padStart(2, "0")

export const mix = (from: Color, to: Color, weight: number): Color => {
  const target = channels(to)
  return `#${channels(from).map((value, i) => hexByte(value * (1 - weight) + (target[i] ?? 0) * weight)).join("")}`
}
