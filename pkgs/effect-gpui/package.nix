{
  lib,
  stdenvNoCC,
  bash,
  nodejs,
  typescript,
  tsdown,
  herdr-app,
  runCommand,
  writeShellApplication,
  effect,
  entry ? "src/index.ts",
  testDir ? "test",
}: let
  root = ../../modules/dev/herdr/effect-gpui;
  modsRoot = ../../modules/dev/herdr/mods;
  layouts = ../../modules/dev/herdr/app/layouts;
  keys = ../../modules/dev/herdr/app/keys.json;
  keysDarwin = ../../modules/dev/herdr/app/keys.darwin.json;

  effectPackage = lib.importJSON "${effect}/packages/effect/package.json";
  version = "${effectPackage.version}-${effect.shortRev}";

  toolchain = "${tsdown}/lib/node_modules/tsdown-toolchain/node_modules";

  generated = map (name: lib.fileset.maybeMissing (root + "/${name}")) [
    ".effect"
    ".effect-root"
    "node_modules"
    "dist"
    "gpui-kit.d.ts"
    "src/styleKeys.generated.ts"
  ];

  src = lib.fileset.toSource {
    inherit root;
    fileset = lib.fileset.difference root (lib.fileset.unions generated);
  };

  modTool = "${src}/build/mod-tool.sh";

  prepare = ''
    export HOME=$TMPDIR
    typesDir=$(mktemp -d)
    echo 'export default {}' > "$typesDir/main.js"
    herdr-app types "$typesDir" >/dev/null
    cp "$typesDir/gpui-kit.d.ts" gpui-kit.d.ts
    ln -sfn ${effect}/packages/effect .effect
    ln -sfn ${effect} .effect-root
    ln -sfn ${toolchain} node_modules
    mkdir -p src
    node build/style-keys.mjs gpui-kit.d.ts > src/styleKeys.generated.ts
  '';

  library = {
    entry,
    testDir,
    control,
    passthru ? {},
  }:
    stdenvNoCC.mkDerivation {
      pname =
        if control
        then "effect-gpui-frozen-smoke"
        else "effect-gpui";
      inherit version src;

      nativeBuildInputs = [nodejs typescript tsdown herdr-app];

      dontConfigure = true;

      buildPhase = ''
        runHook preBuild

        ${prepare}

        if [ ! -f ${lib.escapeShellArg entry} ]; then
          echo "effect-gpui: the entry ${entry} does not exist" >&2
          exit 1
        fi

        tsc -p tsconfig.json --noEmit

        EFFECT_GPUI_ENTRY=${lib.escapeShellArg entry} EFFECT_GPUI_OUT_DIR=dist tsdown
        ${lib.optionalString control ''
          EFFECT_GPUI_FROZEN_PLUGIN=off EFFECT_GPUI_ENTRY=${lib.escapeShellArg entry} EFFECT_GPUI_OUT_DIR=control tsdown
        ''}

        reference='/// <reference path="./gpui-kit.d.ts" />'
        if ! grep -qxF "$reference" dist/effect-gpui.d.ts; then
          { echo "$reference"; cat dist/effect-gpui.d.ts; } > dist/effect-gpui.d.ts.new
          mv dist/effect-gpui.d.ts.new dist/effect-gpui.d.ts
        fi
        cp gpui-kit.d.ts dist/gpui-kit.d.ts

        produced=$(cd dist && ls -A | sort | tr '\n' ' ')
        if [ "$produced" != "effect-gpui.d.ts effect-gpui.js effect-gpui.js.map gpui-kit.d.ts " ]; then
          echo "effect-gpui: expected one bundle, its declarations and its sourcemap, got: $produced" >&2
          exit 1
        fi

        runHook postBuild
      '';

      doCheck = true;
      checkPhase = ''
        runHook preCheck

        run=$(mktemp -d)
        mkdir -p "$run/node_modules"
        cp -R build/stubs/. "$run/node_modules/"
        cp -R dist "$run/dist"
        ${lib.optionalString control ''cp -R control "$run/control"''}

        if [ -d ${lib.escapeShellArg testDir} ]; then
          cp -R ${lib.escapeShellArg testDir} "$run/tests"
          for test in "$run"/tests/*.test.mjs; do
            [ -e "$test" ] || continue
            echo "effect-gpui: $(basename "$test")"
            node --import "$PWD/build/lockdown.mjs" "$test" "$run/dist" ${lib.optionalString control ''"$run/control"''}
          done
        fi

        ${lib.optionalString (!control) ''
          if [ -d fixture ]; then
            for fixture in fixture/*/; do
              ${bash}/bin/bash build/mod-tool.sh typecheck "$run/dist" "$fixture"
            done
          fi
        ''}

        runHook postCheck
      '';

      installPhase = ''
        runHook preInstall
        mkdir -p $out
        cp dist/effect-gpui.js dist/effect-gpui.d.ts dist/effect-gpui.js.map dist/gpui-kit.d.ts $out/
        runHook postInstall
      '';

      inherit passthru;

      meta = {
        description = "Effect UI on herdr-app's gpui-kit, bundled for herdr mods";
        license = lib.licenses.mit;
        platforms = ["aarch64-darwin" "x86_64-linux" "aarch64-linux"];
      };
    };

  package = library {
    inherit entry testDir;
    control = false;
    passthru = {
      inherit typecheck checkMod testMod dev;
      tests = {
        inherit mods;
        frozen-smoke = library {
          entry = "build/smoke.ts";
          testDir = "build/smoke-test";
          control = true;
        };
      };
    };
  };

  typecheck = writeShellApplication {
    name = "effect-gpui-typecheck";
    runtimeInputs = [typescript];
    text = ''exec ${bash}/bin/bash ${modTool} typecheck ${package} "$@"'';
  };

  checkMod = writeShellApplication {
    name = "effect-gpui-check-mod";
    runtimeInputs = [herdr-app];
    text = ''exec ${bash}/bin/bash ${modTool} check ${package} "$@"'';
  };

  testMod = writeShellApplication {
    name = "effect-gpui-test-mod";
    runtimeInputs = [nodejs];
    text = ''
      export HERDR_LAYOUTS=${layouts}
      export HERDR_KEYS=${keys}
      export HERDR_KEYS_DARWIN=${keysDarwin}
      exec ${bash}/bin/bash ${modTool} test ${package} "$@"
    '';
  };

  dev = writeShellApplication {
    name = "effect-gpui-dev";
    runtimeInputs = [nodejs herdr-app];
    text = ''
      if [ "$#" -ne 1 ]; then
        echo "usage: effect-gpui-dev <effect-gpui checkout dir>" >&2
        exit 2
      fi
      cd "$1"
      if [ ! -f tsdown.config.ts ] || [ ! -f build/style-keys.mjs ]; then
        echo "effect-gpui-dev: $1 is not the effect-gpui library directory" >&2
        exit 1
      fi
      typesDir=$(mktemp -d)
      trap 'rm -rf "$typesDir"' EXIT
      echo 'export default {}' > "$typesDir/main.js"
      herdr-app types "$typesDir" >/dev/null
      cp "$typesDir/gpui-kit.d.ts" gpui-kit.d.ts
      ln -sfn ${effect}/packages/effect .effect
      ln -sfn ${effect} .effect-root
      ln -sfn ${toolchain} node_modules
      mkdir -p src
      node build/style-keys.mjs gpui-kit.d.ts > src/styleKeys.generated.ts
      echo "effect-gpui-dev: linked Effect ${version} and generated gpui-kit.d.ts and src/styleKeys.generated.ts in $PWD"
    '';
  };

  effectMods =
    lib.filter (
      name: let
        main = modsRoot + "/${name}/main.js";
      in
        builtins.pathExists main && lib.hasInfix "./lib/effect-gpui.js" (builtins.readFile main)
    )
    (lib.attrNames (lib.filterAttrs (_: type: type == "directory") (builtins.readDir modsRoot)));

  modsSource = lib.fileset.toSource {
    root = modsRoot;
    fileset = lib.fileset.unions (map (name: modsRoot + "/${name}") effectMods);
  };

  modDirs = lib.concatMapStringsSep " " (name: "${modsSource}/${name}") effectMods;

  mods =
    if effectMods == []
    then runCommand "effect-gpui-mods" {} "touch $out"
    else
      runCommand "effect-gpui-mods" {nativeBuildInputs = [typecheck checkMod testMod];} ''
        export HOME=$TMPDIR
        effect-gpui-typecheck ${modDirs}
        effect-gpui-check-mod ${modDirs}
        effect-gpui-test-mod ${modDirs}
        touch $out
      '';
in
  package
