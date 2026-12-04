import { realpathSync } from "node:fs"
import { defineConfig, type UserConfig } from "tsdown"
import { frozenIntrinsics } from "./build/frozen-intrinsics.mjs"
import { inlineAugmentations } from "./build/inline-augmentations.mjs"

const effectSource = realpathSync(".effect/src")

const entry = process.env.EFFECT_GPUI_ENTRY ?? "src/index.ts"
const outDir = process.env.EFFECT_GPUI_OUT_DIR ?? "dist"
const protect = process.env.EFFECT_GPUI_FROZEN_PLUGIN !== "off"

const shared: UserConfig = {
  entry: { "effect-gpui": entry },
  outDir,
  format: "esm",
  platform: "neutral",
  target: "es2023",
  outExtensions: () => ({ js: ".js", dts: ".d.ts" }),
  hash: false,
  clean: true,
  minify: false,
  deps: {
    neverBundle: ["gpui-kit", "gpui-base", "herdr"],
    alwaysBundle: [/^effect(\/|$)/]
  },
  alias: { effect: effectSource },
  outputOptions: { codeSplitting: false }
}

export default defineConfig([
  {
    ...shared,
    sourcemap: true,
    dts: false,
    plugins: protect ? [frozenIntrinsics()] : []
  },
  {
    ...shared,
    plugins: [inlineAugmentations()],
    dts: {
      dtsOnly: true,
      resolve: true,
      compilerOptions: {
        paths: {
          effect: [`${effectSource}/index.ts`],
          "effect/*": [`${effectSource}/*.ts`, `${effectSource}/*/index.ts`]
        }
      }
    }
  }
])
