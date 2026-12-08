set -euo pipefail

usage() {
  echo "usage: mod-tool.sh typecheck|check|test <libDir> <modDir>..." >&2
  exit 2
}

[ "$#" -ge 3 ] || usage
mode=$1
lib=$2
shift 2

case "$mode" in
  typecheck | check | test) ;;
  *) usage ;;
esac

stage() {
  local mod=$1 work=$2
  find "$mod" -mindepth 1 -maxdepth 1 \
    ! -name lib ! -name gpui-kit.d.ts ! -name herdr.d.ts \
    -exec cp -R {} "$work/" \;
  mkdir -p "$work/lib"
  cp "$lib"/effect-gpui.js "$lib"/effect-gpui.d.ts "$lib"/effect-gpui.js.map "$lib"/gpui-kit.d.ts "$work/lib/"
  chmod -R u+w "$work"
}

tool=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

runTests() {
  local mod=$1 work=$2 root
  root=$(dirname "$work")
  mkdir -p "$root/node_modules/effect-gpui-test"
  cp -R "$tool/stubs/." "$root/node_modules/"
  cp "$tool/../test/support.mjs" "$root/node_modules/effect-gpui-test/index.js"
  echo '{"name":"effect-gpui-test","private":true,"type":"module","exports":"./index.js"}' \
    > "$root/node_modules/effect-gpui-test/package.json"
  chmod -R u+w "$root/node_modules"
  local failed=0
  for test in "$work"/test/*.test.mjs; do
    [ -e "$test" ] || continue
    if node --import "$tool/lockdown.mjs" "$test" "$work/lib"; then
      echo "ok test $mod $(basename "$test")"
    else
      echo "failed test $mod $(basename "$test")" >&2
      failed=1
    fi
  done
  return "$failed"
}

status=0
for mod in "$@"; do
  mod=${mod%/}
  if [ ! -f "$mod/main.js" ]; then
    echo "effect-gpui: $mod has no main.js" >&2
    status=1
    continue
  fi
  scratch=$(mktemp -d "${TMPDIR:-/tmp}/effect-gpui-mod.XXXXXX")
  work="$scratch/$(basename "$mod")"
  mkdir "$work"
  stage "$mod" "$work"
  if [ "$mode" = test ]; then
    runTests "$mod" "$work" || status=1
  elif [ "$mode" = typecheck ]; then
    if [ ! -f "$work/jsconfig.json" ]; then
      echo "effect-gpui: $mod has no jsconfig.json" >&2
      status=1
    elif tsc -p "$work/jsconfig.json"; then
      echo "ok typecheck $mod"
    else
      echo "failed typecheck $mod" >&2
      status=1
    fi
  else
    if herdr-app check "$work"; then
      echo "ok check $mod"
    else
      echo "failed check $mod" >&2
      status=1
    fi
  fi
  rm -rf "$scratch"
done
exit "$status"
