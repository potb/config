set -euo pipefail

usage() {
  echo "usage: mod-tool.sh typecheck|check <libDir> <modDir>..." >&2
  exit 2
}

[ "$#" -ge 3 ] || usage
mode=$1
lib=$2
shift 2

case "$mode" in
  typecheck | check) ;;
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

status=0
for mod in "$@"; do
  mod=${mod%/}
  if [ ! -f "$mod/main.js" ]; then
    echo "effect-gpui: $mod has no main.js" >&2
    status=1
    continue
  fi
  work=$(mktemp -d "${TMPDIR:-/tmp}/effect-gpui-mod.XXXXXX")
  stage "$mod" "$work"
  if [ "$mode" = typecheck ]; then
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
  rm -rf "$work"
done
exit "$status"
