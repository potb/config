# chrome

Google Chrome comes from `modules/desktop-apps/chrome.nix`, with the package
and its flags in the `google-chrome` entry of `modules/lib/catalog.nix`.
agent-browser drives the same binary through `AGENT_BROWSER_EXECUTABLE_PATH`.

## Temporary directories in /tmp

Chrome, and above all the headless instances agent-browser starts, leave
`/tmp/com.google.Chrome.*`, `/tmp/.org.chromium.Chromium.*` and
`/tmp/scoped_dir*` behind when they are killed. Over a few days of uptime this
grew to a very large number of entries on charon.

charon keeps `/tmp` on disk and normally sets `boot.tmp.cleanOnBoot`, so
`systemd-tmpfiles-setup` deletes all of `/tmp` during boot, and nothing after
`sysinit.target` starts until it finishes. With that many entries it took
tens of seconds. The kernel command line has `quiet` and `loglevel=0`, so the
screen stayed black without greetd, the machine looked hung, and rebooting
killed the cleanup so the next boot started over. In November 2026 this
looked like broken NixOS generations, although older generations failed the
same way.

The setting is temporarily off since 2026-12-23, because an agent workflow
resumes after the reboot from files kept in `/tmp/opencode`. Set it back to
`true` once that work is done. Until then only the daily age rules empty `/tmp`.

The `e` rules in `chrome.nix` make the daily `systemd-tmpfiles-clean.timer`
delete the contents of those directories once they are older than a day. The
emptied directories go with the stock `q /tmp ... 10d` rule. They are `e`
rules rather than `R` rules on purpose: activation runs
`systemd-tmpfiles --remove`, which would delete the directories of a running
Chrome on every switch.

To check whether `/tmp` is filling up again, count its entries:

```sh
ls -f /tmp | wc -l
```

## ERR_NETWORK_CHANGED with Docker

Chrome aborts requests and shows `ERR_NETWORK_CHANGED` when a host interface
address changes. Each container start or stop adds or removes a `veth`
interface with an IPv6 link-local address, which counts as such a change.

A udev rule in `modules/containers/containers.nix` disables IPv6 on `veth*`,
`br-*` and `docker0` when they are added. Interfaces that already exist keep
their address until they are recreated or the host reboots. Creating a Docker
network still adds an IPv4 address to its bridge, so it can still interrupt
Chrome. IPv6 Docker networks are not supported on the host side with this rule.

## Extensions

Bitwarden is the one extension the configuration installs; the rest come from
Chrome Sync. `modules/desktop-apps/chrome.nix` declares it differently per
platform, because Chrome on macOS only honours `ExtensionInstallForcelist`
from managed preferences, which need MDM.

- **Linux (charon).** A managed policy file,
  `/etc/opt/chrome/policies/managed/extensions.json`, force-installs it from
  the Chrome Web Store. It cannot be removed from the extensions page.
- **macOS (kerberos).** An external extension file,
  `/Library/Application Support/Google/Chrome/External Extensions/<id>.json`,
  with the Web Store update URL, written by the system activation as root.
  The per-user folder under `~/Library/Application Support/Google/Chrome` is
  off limits: macOS protects another app's data folder, and Home Manager's
  `mkdir` there fails with `Operation not permitted`. Chrome offers to enable it at its next start;
  accept once. Removing it by hand is remembered and Chrome does not install
  it again.

On kerberos the Bitwarden desktop app is installed too (`bitwarden` cask in
`modules/gui/darwin/apps.nix`): the extension unlocks with Touch ID only
through the desktop app. Enable it once in the app (Settings, "Unlock with
Touch ID" and "Allow browser integration"), then in the extension (Settings,
"Unlock with biometrics").
