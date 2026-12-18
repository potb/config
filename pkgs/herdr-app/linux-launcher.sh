#!@bash@/bin/bash
real=@herdrApp@/bin/herdr-app
cgroupRoot=@cgroupRoot@
procRoot=@procRoot@
unit=herdr-app.service
class=herdr-app

if [ "$#" -ne 0 ] || ! command -v systemctl >/dev/null 2>&1; then
  exec "$real" "$@"
fi

load=$(systemctl --user show --property=LoadState --value "$unit" 2>/dev/null) || load=
if [ "$load" != loaded ]; then
  exec "$real"
fi

window_running() {
  local group pid exe
  group=$(systemctl --user show --property=ControlGroup --value "$unit" 2>/dev/null) || return 0
  if [ -z "$group" ] || [ ! -r "$cgroupRoot$group/cgroup.procs" ]; then
    return 0
  fi
  while read -r pid; do
    exe=$(readlink "$procRoot/$pid/exe" 2>/dev/null) || continue
    case ${exe##*/} in
    *herdr-app*) return 0 ;;
    esac
  done <"$cgroupRoot$group/cgroup.procs"
  return 1
}

if systemctl --user --quiet is-active "$unit"; then
  if ! window_running; then
    exec systemctl --user restart "$unit"
  fi
  if command -v hyprctl >/dev/null 2>&1; then
    hyprctl --quiet --instance 0 dispatch "hl.dsp.focus({ window = \"class:^($class)\$\" })" >/dev/null 2>&1 ||
      hyprctl --quiet --instance 0 dispatch focuswindow "class:^($class)\$" >/dev/null 2>&1
  fi
  exit 0
fi

systemctl --user reset-failed "$unit" >/dev/null 2>&1
exec systemctl --user start "$unit"
