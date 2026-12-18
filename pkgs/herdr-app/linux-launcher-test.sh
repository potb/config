#!/usr/bin/env bash
set -euo pipefail

template=$1
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

bashDir=$(dirname "$(dirname "$(command -v bash)")")
app=$work/app
stubs=$work/stubs
cgroups=$work/cgroup
procs=$work/proc
log=$work/log
group=/user.slice/herdr.slice/herdr-app.service
mkdir -p "$app/bin" "$stubs" "$cgroups$group" "$procs"

launcher=$work/herdr-app
text=$(<"$template")
text=${text//@bash@/$bashDir}
text=${text//@herdrApp@/$app}
text=${text//@cgroupRoot@/$cgroups}
text=${text//@procRoot@/$procs}
printf '%s\n' "$text" >"$launcher"
chmod +x "$launcher"

cat >"$app/bin/herdr-app" <<EOF
#!$bashDir/bin/bash
echo "real \$*" >>"$log"
EOF

cat >"$stubs/systemctl" <<EOF
#!$bashDir/bin/bash
echo "systemctl \$*" >>"$log"
case "\$*" in
*--property=LoadState*) echo "\$STUB_LOAD" ;;
*--property=ControlGroup*) echo "$group" ;;
*is-active*) [ "\$STUB_ACTIVE" = 1 ] ;;
esac
EOF

cat >"$stubs/hyprctl" <<EOF
#!$bashDir/bin/bash
echo "hyprctl \$*" >>"$log"
EOF
chmod +x "$app/bin/herdr-app" "$stubs/systemctl" "$stubs/hyprctl"

processes() {
  rm -rf "${procs:?}"/*
  : >"$cgroups$group/cgroup.procs"
  local pid=100 exe
  for exe in "$@"; do
    mkdir -p "$procs/$pid"
    ln -s "$exe" "$procs/$pid/exe"
    echo "$pid" >>"$cgroups$group/cgroup.procs"
    pid=$((pid + 1))
  done
}

failed=0

launch() {
  : >"$log"
  env -i PATH="$stubs:$PATH" STUB_LOAD="$1" STUB_ACTIVE="$2" "${@:3}" "$launcher" "${LAUNCH_ARGS[@]}" || true
}

expect() {
  local name=$1 pattern=$2
  if ! grep -Eq -- "$pattern" "$log"; then
    echo "FAIL $name: no line matching '$pattern' in:" >&2
    cat "$log" >&2
    failed=1
  fi
}

refuse() {
  local name=$1 pattern=$2
  if grep -Eq -- "$pattern" "$log"; then
    echo "FAIL $name: unexpected line matching '$pattern' in:" >&2
    cat "$log" >&2
    failed=1
  fi
}

LAUNCH_ARGS=(status)
launch loaded 1
expect "an argument runs the binary" '^real status$'
refuse "an argument runs the binary" '^systemctl'

LAUNCH_ARGS=()
launch not-found 0
expect "an unloaded unit runs the binary" '^real $'

launch loaded 0
expect "an inactive unit is started" '^systemctl --user start herdr-app.service$'
refuse "an inactive unit is started" '^real'

launch loaded 0 HERDR_APP_UNIT=1
expect "an inherited HERDR_APP_UNIT still goes through the unit" '^systemctl --user start herdr-app.service$'
refuse "an inherited HERDR_APP_UNIT still goes through the unit" '^real'

processes /nix/store/x-herdr-app/bin/.herdr-app-wrapped /nix/store/x-bash/bin/bash
launch loaded 1
expect "an active unit with its window is focused" '^hyprctl --quiet --instance 0 dispatch hl\.dsp\.focus\(\{ window = "class:\^\(herdr-app\)\$" \}\)$'
refuse "an active unit with its window is focused" '^systemctl --user (start|restart)'
refuse "an active unit with its window is focused" '^real'

processes /nix/store/x-bash/bin/bash
launch loaded 1
expect "an active unit whose window is gone is restarted" '^systemctl --user restart herdr-app.service$'
refuse "an active unit whose window is gone is restarted" '^hyprctl'

if [ "$failed" -ne 0 ]; then
  exit 1
fi
echo "herdr-app launcher: all branches behave"
