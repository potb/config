# kerberos

A MacBook Pro on Apple silicon (`aarch64-darwin`) managed with nix-darwin. It
is the only darwin host. Nix itself is Determinate Nix, installed by the
Determinate installer, and the configuration uses the Determinate nix-darwin
module (`determinate.darwinModules.default`) instead of nix-darwin's own Nix
management. The README has the step list for a fresh Mac, see
[Bootstrapping a Mac](../README.md#bootstrapping-a-mac). This page explains why
the configuration is the way it is, and the macOS side of the first install.

The host is defined by `hosts/kerberos/configuration.nix` and the three files in
`hosts/kerberos/modules/`: `homebrew.nix`, `services.nix` and
`meeting-notes.nix`. Applications and settings that several hosts could share
come from the trait sets selected in `flake.nix`.

## Verification limit

The Mac cannot be built from charon, because charon is `x86_64-linux` and the
system closure needs `aarch64-darwin` builders. `scripts/flake-check` evaluates
the Darwin configuration and its `drvPath`, which catches option and type
errors, missing files and bad references. `nix flake check` alone does not
evaluate that `drvPath`: its checks only read parts of the Darwin `config`, such
as the packages and casks. Neither builds anything. The first full build
happens at the first switch on the Mac, so a change that evaluates can still
fail there, for example on a cask that no longer exists or a hash that only a
build checks.

## Nix settings

`nix.enable` is `false` under Determinate Nix, since Determinate manages the
daemon and `/etc/nix/nix.conf`. That makes `nix.settings` inert: nix-darwin
ignores it. Settings go through `determinateNix.customSettings`, which the
Determinate module writes to `/etc/nix/nix.custom.conf`. The host sets
`max-jobs = "auto"` and `cores = 4`, so Nix runs as many jobs as there are
cores while each job is capped at four.

## Homebrew

nix-homebrew installs and pins Homebrew, and `homebrew.nix` drives
`brew bundle` from the Darwin configuration.

- **Declarative taps.** `mutableTaps = false`, and the only taps are
  `homebrew/homebrew-core` and `homebrew/homebrew-cask`, taken from flake
  inputs. There is no third-party tap any more: AeroSpace and JankyBorders come
  from nixpkgs, so nothing needs a tap that `brew tap` would otherwise add by
  hand. `homebrew.taps` is derived from `nix-homebrew.taps`, so the two lists
  cannot drift apart.
- **No shell integration.** `enableZshIntegration` and `enableBashIntegration`
  are `false`. The integration runs `brew shellenv` at the top of the shell
  startup, which puts `/opt/homebrew/bin` and `/opt/homebrew/sbin` at the front
  of `PATH` and lets Homebrew binaries shadow the Nix ones. Instead
  `environment.systemPath` gets `/opt/homebrew/bin` through `lib.mkAfter`, so it
  sits at the end of `PATH` and only supplies what Nix does not.
- **Cleanup.** `onActivation.cleanup = "zap"` removes any cask or formula that
  is not declared, with its data. `autoUpdate` and `upgrade` are `false`, so
  activation never changes versions on its own. Upgrade with `brew upgrade`
  when you choose to.
- **Rosetta.** `nix-homebrew.enableRosetta` is `true`, because Homebrew under
  `/opt/homebrew` needs it for any Intel-only formula. `services.nix` also runs
  `softwareupdate --install-rosetta --agree-to-license` from
  `extraActivation`, which installs Rosetta itself and is a no-op once present.
- **Casks come from the traits.** The package catalogue in
  `modules/lib/catalog.nix` carries the `darwin.homebrew.casks` of each
  application. The `gui/darwin` set adds `karabiner-elements`, `raycast` and
  `linearmouse`. Adding a trait to the host in `flake.nix` is what
  adds its cask: do not list casks again in `homebrew.nix`.
- **App Store.** `homebrew.masApps` is empty. If an entry is ever added, the Mac
  must be signed in to the App Store before the switch, because `mas` cannot
  sign in from the command line and the bundle step fails without a session.

## Nix Apps link

`services.nix` builds a `buildEnv` of every `/Applications` folder in
`environment.systemPackages` and links each `.app` into
`/Applications/Nix Apps`, so Spotlight and Raycast find applications installed
through Nix. `ln -sf` is used on purpose: macOS aliases made by Finder are not
followed by Spotlight, symbolic links are.

## System defaults

- **Dock.** `persistent-apps = []`, so the Dock holds no pinned applications and
  nothing is added when an application is installed. Recent applications are
  hidden and the Dock autohides.
- **Quarantine.** `LaunchServices.LSQuarantine = false` removes the "downloaded
  from the internet" prompt for opened files and applications.
- **Names.** `networking.hostName`, `computerName` and `localHostName` are all
  `kerberos`. `localHostName` is the Bonjour name (`kerberos.local`). Without it
  macOS derives one from the computer name and appends `-2` whenever it sees a
  clash on the network, and the SSH name then changes under you.
- **Sleep.** Nothing is set under `power.sleep`, so macOS keeps its default
  sleep timers.
- **Touch ID for sudo.** `security.pam.services.sudo_local.touchIdAuth` is
  `true`, with `reattach = true` so it also works inside `tmux`. nix-darwin
  writes `/etc/pam.d/sudo_local`, which survives macOS updates, unlike edits to
  `/etc/pam.d/sudo`.
- **Firewall.** The application firewall is on in stealth mode, with signed
  applications allowed through (`allowSigned`, `allowSignedApp`) and
  `blockAllIncoming = false`. Stealth mode makes the Mac ignore unsolicited
  probes such as ping.
- **Certificate authority.** `security.pki.caCertificateBlacklist` removes
  `Comodo AAA Services root` from the system trust store.

## Keyboard

Three needs share the modifier keys: an AeroSpace chord that no application
sees, a real Alt (Meta) for the shell, editors and herdr, and the qwerty-fr
accent layer, which macOS reaches through Option. AeroSpace cannot tell left
and right modifiers apart, so the chord cannot live on one Option key alone.
The chord therefore moves to Caps Lock, and the two Option keys split the
other two needs.

| Physical key | What it does | Configured in |
|---|---|---|
| Caps Lock, held | `ctrl-cmd-alt`, the AeroSpace modifier | Karabiner rule, `modules/gui/darwin/keyboard.nix` |
| Caps Lock, tapped alone | Escape | same Karabiner rule |
| Left Option | Alt (Meta) in Ghostty and herdr-app | Ghostty `macos-option-as-alt = "left"`, herdr-app `option_as_alt = "left"` |
| Right Command | Right Option, so qwerty-fr accents | Karabiner rule, `modules/gui/darwin/keyboard.nix` |
| Right Option | Right Command | same Karabiner rule |
| Left Command | Command, unchanged | nothing |

- **Caps Lock.** One Karabiner manipulator sends `left_control` with
  `left_command` and `left_option` while the key is held, and `escape` when it
  is pressed and released alone within 200 ms
  (`basic.to_if_alone_timeout_milliseconds`, set on the manipulator). Shift
  and the other held modifiers pass through, so Caps Lock plus Shift plus a
  digit reaches `ctrl-cmd-alt-shift-<digit>`. The AeroSpace bindings in
  `modules/gui/darwin/aerospace.nix` keep `ctrl-cmd-alt`. The Caps Lock toggle
  itself is gone.
- **Right side swap.** On the MacBook keyboard the right Command key sits next
  to the space bar and the right Option key further out. The accents are typed
  far more often than a right-hand Command shortcut, so the key under the
  thumb becomes right Option. Karabiner rewrites the key code, so applications
  see a real right Option and compose with it.
- **Left Option as Meta.** Ghostty (`modules/gui/terminal.nix`) and herdr-app
  both take an `option_as_alt` style setting with a `left` value: left Option
  sends Alt, right Option keeps composing characters. Karabiner no longer
  touches left Option at all. herdr-app's own default, `auto`, only turns
  Option into Alt on US and ABC layouts, which leaves qwerty-fr without any
  Alt, so the setting has to be explicit. herdr-app rewrites its
  `settings.json` from its Settings window, so the key is merged with `jq` at
  activation instead of linking the file. That merge lives in
  `modules/dev/herdr.nix` (`home.activation.herdrAppSettings`) with the other
  herdr-app settings, see [herdr.md](herdr.md).
- **Input source.** Installing the qwerty-fr cask only adds the layout bundle
  under `/Library/Keyboard Layouts`; macOS keeps typing with U.S. until the
  layout is enabled and selected. `hosts/kerberos/configuration.nix` writes
  `AppleEnabledInputSources` and `AppleSelectedInputSources` in
  `com.apple.HIToolbox` with the layout's id (`-7247`, from the `<keyboard>`
  element of `qwerty-fr.keylayout`). macOS reads them at login, so the first
  switch needs a logout, or picking qwerty-fr once in the input menu.
- **Deployment.** Karabiner-Elements owns `~/.config/karabiner/karabiner.json`
  and rewrites it whenever its settings change, which rules out a store
  symlink. Activation (`home.activation.karabinerRules`) installs the rules
  under `assets/complex_modifications/keyboard.json`, which only offers them
  in the Karabiner UI, then merges them into every profile with `jq`, matched
  by description so a second run changes nothing. Descriptions listed in
  `retiredRuleDescriptions` are removed on the same pass: they are the rules
  of earlier schemes (left Option as the AeroSpace chord, right Command as a
  terminal Alt in Ghostty). The old `aerospace.json` asset is deleted.
- **Permissions.** Karabiner needs Input Monitoring for its grabber and the
  approval of its driver extension, and AeroSpace needs Accessibility. Until
  they are granted, Caps Lock stays Caps Lock and the right keys are not
  swapped. See step 7 of the first install below.

## Keys and secrets

- **SSH key.** The private key lives only on the Mac, in `~/.ssh/id_ed25519`,
  protected by a passphrase that the macOS keychain holds. The `Host *` block
  sets `IdentityFile ~/.ssh/id_ed25519`, `IdentitiesOnly yes`,
  `AddKeysToAgent yes` and `UseKeychain yes`, so the first connection loads the
  key into the agent and reads the passphrase from the keychain.
  `UseKeychain` exists only in Apple's OpenSSH. Home Manager installs no ssh
  binary (`programs.ssh.package` is `null`), so `/usr/bin/ssh` reads the
  configuration, and `IgnoreUnknown UseKeychain` keeps any other ssh from
  rejecting it. On Linux the `Host *` block keeps `AddKeysToAgent no`.
- **Authorised key.** `shared/keys.nix` maps a host name to its public key.
  `modules/lan/ssh-lan.nix` authorises the `kerberos` entry on charon, guarded
  by `keys ? kerberos`. After a new key is generated on the Mac, replace that
  entry with the new public key and run `nh os switch .` on charon. The
  `phone` entry is the key of the herdr mobile app, authorised on charon the
  same way; a new phone means replacing that entry. Keys go only through this
  file, never by hand in `~/.ssh/authorized_keys`.
- **Reaching charon.** The `charon` ssh host sets `HostName charon`, a name
  Tailscale MagicDNS resolves to charon's tailnet address, so `ssh charon` and
  a herdr machine added from that host work away from home too. charon trusts
  `tailscale0`, so port 22 is open there. `charon.local` (mDNS) only resolves
  on the home LAN.
- **sops.** The Mac has runtime sops secrets for herdr-app only: the Linear
  key, `ship-repo.json` and the OpenRouter and Vercel keys of ai-spend, declared
  in `modules/dev/herdr-secrets.nix` for both hosts (paths and keys in the
  Credentials section of [herdr.md](herdr.md#credentials)). sops-nix runs them
  from a launchd agent (`sops-nix`, `RunAtLoad`) and again at each switch, and
  logs to `~/Library/Logs/SopsNix/`. Upstream re-runs the agent at each
  switch with `launchctl bootout` then `bootstrap`; `bootout` returns before
  the agent is gone, so `bootstrap` races it and fails with
  `Bootstrap failed: 5: Input/output error`, which fails the whole switch.
  `modules/base/sops.nix` replaces that step with `launchctl kickstart -k`
  when the agent is loaded, and `bootstrap` only when it is not. The Home Manager sops module sets
  `sops.age.keyFile` to `~/.config/sops/age/keys.txt` and exports
  `SOPS_AGE_KEY_FILE` with the same path in the session, so sops-nix, `sops`
  and `scripts/private-data` find the key. Without that key at switch time the
  secrets are not written and the mods show their missing-key states. The
  sign-ins those mods also need (`gh`, `claude`, `vercel`) stay interactive,
  see the same section. `.sops.yaml` already lists kerberos as a
  recipient (the `&kerberos` anchor under `keys`, referenced under
  `key_groups`), and `secrets/*.yaml` are encrypted for it, so a Mac that
  restores the same key from its backup decrypts them as is. Only when the
  Mac's age key changes, replace the `&kerberos` value with the recipient that
  `age-keygen -y ~/.config/sops/age/keys.txt` prints, then run
  `sops updatekeys -y secrets/*.yaml` on charon, which already holds a
  decrypting key, and commit the result. Keep a backup of the private key
  outside the Mac.
- **git-crypt.** Run `scripts/private-data unlock` before the first switch, once
  the age key is in place. The flake reads git-crypt files at evaluation time,
  so an evaluation of a locked checkout fails or reads ciphertext.

## agentmemory

The host sets `services.agentmemory.mode = "client"`, so no server runs on the
Mac and the agents talk to charon. They find it through
`~/.config/agentmemory/client.env`, which holds `AGENTMEMORY_URL` and
`AGENTMEMORY_SECRET` and stays out of the Nix store. Create it by hand after
joining the tailnet. Without it the activation only prints a warning, and the
agents talk to `http://127.0.0.1:3111`, where nothing listens. The file's
format is in [agentmemory.md](agentmemory.md#several-machines).

## meeting-notes

`hosts/kerberos/modules/meeting-notes.nix` sets `services.meeting-notes.enable`
to `false`, so no launchd agent for meeting-notes or screenpipe exists on the
Mac. See [meeting-notes.md](meeting-notes.md).

## Permissions macOS keeps to itself

TCC permissions (Accessibility, Full Disk Access, Input Monitoring, Local
Network, Screen Recording and the rest) cannot be granted declaratively without
an MDM profile. Nothing in this repository sets them, and no setting could,
because macOS binds each grant to a code signature and a path. After a switch,
open System Settings, Privacy and Security, and grant what a tool asks for. A
new tool, or an update that changes a path in the Nix store, asks again.

## First install on macOS 27

Do the steps in this order. Each one fixes a failure seen or documented on this
macOS version.

1. **Update macOS first.** Install every available update, including point
   releases, before Nix. A major macOS update can leave the `/nix` volume or the
   Nix build users in a bad state, so Nix goes on a system that is already
   current.
2. **Install Determinate Nix.** Use a recent Determinate installer (the
   `install.determinate.systems/nix` one), not an older copy or the upstream
   installer, so that it knows the macOS version.
3. **Clone, unlock and switch.** Follow the README steps up to the first
   switch, then run `darwin-rebuild switch --flake .#kerberos` through
   `nix run nix-darwin#darwin-rebuild`.
4. **Reboot.** Then open System Settings, General, Login Items and Extensions
   (Ouverture et extensions on a French system), and check for an item named
   `sh`. Activation can register one, and if it is switched off the launch agents
   and login items that this configuration declares do not start, so switch it
   on.
5. **Full Disk Access for the store `bash`.** Activation scripts that touch
   protected folders fail with `Operation not permitted` until the `bash` that
   nix-darwin runs has Full Disk Access (nix-darwin issue 1792). In Privacy and
   Security, Full Disk Access, add the `bin/bash` of the current system's bash
   from `/nix/store`. The path changes when bash changes, so repeat it if the
   error returns after an update.
6. **Check the `/nix` mount.** `mount | rg /nix` and `ls /nix/store` should
   work after the reboot. If the volume is missing, the installer's APFS volume
   did not mount, which step 1 is meant to avoid.
7. **Grant Device Control and Data Access.** For AeroSpace, Karabiner-Elements,
   LinearMouse and Raycast, enable Accessibility and Input Monitoring where
   asked, and approve the Karabiner driver extension. On macOS 27 these prompts
   are labelled "Device Control" and "Data Access".
8. **Tailscale.** Approve the system extension, and allow Local Network access
   when asked, then run `tailscale up` from the app.
9. **Check Touch ID for sudo.** Run `sudo -v`: it must prompt for a fingerprint.
10. **Purge stale tailnet nodes.** In the Tailscale admin console, delete the
    nodes that earlier installs of this Mac left under its old and current
    names, before joining, so this install can take the `kerberos` name
    instead of a suffixed one.
