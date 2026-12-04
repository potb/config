import { div, View, type AsyncContext, type Context, type Element, type ViewClass } from "gpui-kit"
import { v_flex } from "gpui-base"
import * as herdr from "herdr"
import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import type * as Fiber from "effect/Fiber"
import * as Layer from "effect/Layer"
import type * as Component from "effect/ui/Component"
import * as Renderer from "effect/ui/Renderer"
import { live } from "./GpuiHost.ts"
import { makeHost, replayRoot, type GNode } from "./Host.ts"
import { themed, type Theme } from "./Theme.ts"
import { installTimers } from "./timers.ts"
import type { Elements } from "./Vocabulary.ts"

export { Host, live as hostLayer, type ExecOptions, type ExecResult } from "./GpuiHost.ts"
export { replay, replayRoot, type GNode } from "./Host.ts"
export { isThemed, mix, type Theme, Themed, themed, type ThemeKey, themeKeys } from "./Theme.ts"
export {
  type Args,
  type Call,
  callsProp,
  type ClickPayload,
  component,
  Elements,
  GpuiElement,
  type H,
  type Handlers,
  type StyleKey,
  type Styles,
  type TagName,
  tagNames,
  tags,
  vocabulary
} from "./Vocabulary.ts"

export interface ViewOptions<Props, R> {
  readonly props?: Props | undefined
  readonly layer?: Layer.Layer<R, unknown> | undefined
}

export type ViewArgs<Props, R> = [R] extends [never] ? [options?: ViewOptions<Props, never>]
  : [options: ViewOptions<Props, R>]

const errorLimit = 1500

const truncate = (text: string): string => text.length <= errorLimit ? text : `${text.slice(0, errorLimit)}...`

export const currentTheme = (): Theme => herdr.theme() as unknown as Theme

export const view = <Name extends string, Props, Model, Msg, Events, R>(
  component: Component.Members<Name, Props, Model, Msg, Events, R, Elements, any>,
  ...[options]: ViewArgs<Props, R>
): ViewClass => {
  const layer = (options?.layer ?? Layer.empty) as Layer.Layer<R, unknown>
  return class EffectGpuiView extends View {
    #root: GNode | undefined = undefined
    #fiber: Fiber.Fiber<never, unknown> | undefined = undefined
    #failure: string | undefined = undefined
    #release: (() => void) | undefined = undefined
    #dirty = false
    #done = false
    #wake: (() => void) | undefined = undefined

    override init(props: unknown, cx: AsyncContext): void {
      this.#release = installTimers(cx)
      const { host, root } = makeHost(() => this.#signal())
      this.#root = root
      const mountProps = (options?.props ?? props ?? {}) as Props
      const program = Renderer.mount(component, mountProps as Component.PropsInput<Props>, root, {
        fallback: (failure, h) =>
          h.div.text_color(themed((t) => t.blocked)).children(truncate(Cause.pretty(failure.cause)))
      }).pipe(
        Effect.andThen(Effect.never),
        Effect.scoped,
        Effect.provide(Renderer.layer(host)),
        Effect.provide(layer),
        Effect.provide(live)
      ) as Effect.Effect<never, unknown>
      const fiber = Effect.runFork(program)
      this.#fiber = fiber
      fiber.addObserver((exit) => {
        this.#release?.()
        this.#release = undefined
        this.#done = true
        if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)) {
          this.#failure = truncate(Cause.pretty(exit.cause))
        }
        this.#signal()
      })
      cx.spawn(async (task) => {
        await null
        for (;;) {
          if (!this.#dirty) {
            await new Promise<void>((resolve) => {
              this.#wake = resolve
            })
          }
          this.#dirty = false
          try {
            task.notify()
          } catch {
            this.#stop()
            return
          }
          if (this.#done) return
        }
      })
    }

    #signal(): void {
      this.#dirty = true
      const wake = this.#wake
      this.#wake = undefined
      wake?.()
    }

    #stop(): void {
      this.#fiber?.interruptUnsafe()
    }

    override close(_cx: AsyncContext): void {
      this.#stop()
    }

    override render(_cx: Context): Element | string {
      const root = this.#root
      const theme = currentTheme()
      const content = root === undefined ? "" : replayRoot(root, theme)
      if (this.#failure === undefined) return content
      return v_flex().child(content).child(div().text_color(theme.blocked).child(this.#failure))
    }
  }
}
