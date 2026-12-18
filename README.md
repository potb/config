# NixOS Configuration

Personal NixOS and nix-darwin configuration for my machines.

## Machines

| Host | System | Description |
|------|--------|-------------|
| `charon` | x86_64-linux | NixOS workstation, game troubleshooting see [docs/gaming.md](docs/gaming.md), GPU see [docs/amdgpu.md](docs/amdgpu.md), swap see [docs/zram.md](docs/zram.md) |
| `kerberos` | aarch64-darwin | macOS, MacBook Pro M1 Pro, see [docs/kerberos.md](docs/kerberos.md) |

## Usage

### Rebuild

```bash
# NixOS (charon)
nh os switch .

# macOS (kerberos), see Setup for the first run
nh darwin switch . -H kerberos
```

Meeting notes (detection, recording, transcription) are described in
[docs/meeting-notes.md](docs/meeting-notes.md).

### Format

```bash
nix fmt
```

### Check

```bash
nix flake check
```

`scripts/flake-check`, which the pre-commit hook runs, also evaluates every
host's system `drvPath` and runs `scripts/check-git-crypt`. That script fails
when a file under the git-crypt filter is committed in clear or, in an
unlocked checkout, sealed twice.

## Structure

```
.
├── flake.nix              # Entry point, inputs, outputs
├── hosts/                 # One directory per machine
│   └── <host>/
│       ├── configuration.nix
│       └── modules/       # Modules only this host loads
├── modules/               # Capability traits, composed per host
│   ├── base/              # Every machine, every platform
│   ├── linux/             # Every Linux machine, server or workstation
│   ├── gui/               # Has a screen and a human at it
│   ├── desktop-apps/      # Applications a human opens to get work done
│   ├── leisure/           # Applications a human opens for fun
│   ├── workstation/       # Desk machine: external monitors, always on mains
│   ├── dev/               # Builds software
│   ├── containers/        # Runs containers
│   ├── agents/            # Runs the coding agents
│   ├── tailscale/         # Joins the tailnet
│   ├── exit-node/         # Offers itself as an exit node
│   ├── lan/               # Reachable on the LAN and not beyond
│   ├── darwin/            # macOS only
│   └── lib/               # The package catalog and its channel resolver
├── shared/                # Cross-platform odds and ends
├── overlays/              # Package overlays
├── scripts/               # Helpers referenced by the checks and docs
└── docs/                  # Runbooks and the traps worth remembering
```

A trait answers "does this machine do X", never "is this machine a Y". Hosts
compose them, so `charon` and `kerberos` visibly share `base`, `gui`,
`desktop-apps`, `leisure`, `dev`, `containers`, `agents`, `lan` and
`tailscale`, and differ only in that `charon` adds `linux`, `workstation` and
`exit-node` where `kerberos` adds `darwin`:

| Host | Traits |
|------|--------|
| `charon` | base linux gui desktop-apps leisure workstation dev containers agents lan tailscale exit-node |
| `kerberos` | base gui desktop-apps leisure dev containers agents lan tailscale darwin |

Every trait evaluates on its own. Those that would otherwise need a secrets
backend declare their own option with a working default instead, so `tailscale`
enables without an auth key. Adding a trait to a host is a one-word change,
never a prerequisite hunt.

Traits split by platform where the platforms share nothing: `gui/linux` is a
Wayland stack and `gui/darwin` is a tiling window manager, and the loader picks
between them from the host's platform. Architecture is not a trait; the handful
of packages that differ use `lib.optionals` in place.

### PATH order

Nix-managed directories always come first on PATH. The last step of the zsh
init (`modules/base/shell.nix`) moves every entry under `/nix`, `/run/wrappers`,
`/run/current-system`, `/etc/profiles/per-user`, `~/.nix-profile` and
`~/.local/state/nix` ahead of the rest, keeping their relative order and
dropping duplicates. fnm's Node, `~/.local/bin` and `~/.cargo/bin` follow, so a
binary installed by hand with the same name as a Nix one, such as an npm global
`claude`, never shadows it. fnm switches Node versions by repointing its own
directory, not by editing PATH, so the order holds after a `cd`. Entries that
direnv adds later in a project still go first.

### Package channels

A trait says what a machine needs. Where a package can arrive by more than one
route, the host says which one. A trait declares the need in a `packages` list
beside the usual `nixos`, `darwin` and `home` attributes:

```nix
{
  packages = ["ghostty"];

  home.programs.ghostty.enable = true;
}
```

`modules/lib/catalog.nix` holds one recipe per channel per package. A recipe is
a configuration fragment rather than only a package, which is what lets a
package arrive from Homebrew while home-manager keeps writing its config: the
Homebrew recipe for Ghostty installs the cask and sets
`programs.ghostty.package` to `null`, an arrangement home-manager supports on
purpose.

```nix
ghostty = {
  defaultChannel = {
    linux = "nixpkgs";
    darwin = "homebrew-cask";
  };

  channels = {
    nixpkgs = { ... };
    homebrew-cask = { ... };
  };
};
```

A host overrides any default through `mkHost`'s `channels` argument, where
`"none"` means the machine deliberately goes without:

```nix
channels = {
  slack = "none";
};
```

A host may only steer a package one of its traits already asked for. Naming
anything else is a mistake rather than a shorthand for installing it, and says
so, because a `channels` entry that quietly added software would defeat the
point of reading a host's trait list to know what it runs.

Two mistakes fail during evaluation rather than at build time or silently.
Naming a channel a package does not offer reports the ones it does, and
choosing `nixpkgs` where nixpkgs has no build for the host's architecture says
so, which is why an aarch64-linux machine would decline Slack by name instead
of relying on an `isx86_64` guard it would be easy to misread. Each recipe
states its own availability rather than the resolver inferring it from the
package name, since a catalog key and a nixpkgs attribute need not match:
`qwerty-fr` is `pkgs.qwertyFr`.

Adding a channel means adding a key to a catalog entry. The resolver enumerates
whatever is there, so it needs no change to learn about one.

Enrol a package only when there is a real choice to make. Something that comes
from nixpkgs everywhere is a plain `home.packages` entry and gains nothing from
the indirection.

Flake inputs should follow this flake's `nixpkgs` unless there is a reason not
to. An input that pins its own nixpkgs builds against a second package set: it
duplicates much of the closure, ignores the overlays here, and can fail on
upstream breakage that current nixpkgs has already fixed.

## Setup

After cloning, install git hooks:

```bash
lefthook install
```

### Bootstrapping a Mac

These steps take a freshly installed Mac to a working `kerberos`, in order.

1. Remove the nodes earlier installs of this Mac left in the Tailscale admin
   console, under its old and current names, so the new install can take the
   `kerberos` name on the tailnet.

2. Install the command line developer tools:

   ```bash
   xcode-select --install
   ```

3. Install Determinate Nix. The Darwin configuration is written against its
   module rather than nix-darwin's own Nix management:

   ```bash
   curl -fsSL https://install.determinate.systems/nix | sh -s -- install --determinate
   ```

4. Clone this repository over HTTPS, since no SSH key exists yet:

   ```bash
   git clone https://github.com/potb/config ~/projects/potb/config
   ```

5. Create the machine's age key, then keep a backup of the private key outside
   the Mac:

   ```bash
   mkdir -p ~/.config/sops/age
   nix shell nixpkgs#age -c age-keygen -o ~/.config/sops/age/keys.txt
   ```

6. `.sops.yaml` already lists kerberos as a recipient (the `&kerberos` anchor
   under `keys`, `*kerberos` under `key_groups.age`). Skip this step when the
   restored key prints that same public key. Only when the Mac's age key is
   new, replace the `&kerberos` value on charon with the new public key,
   re-encrypt, then commit and push:

   ```bash
   nix run nixpkgs#sops -- updatekeys -y secrets/*.yaml
   ```

7. On the Mac, pull and unlock the private files before any switch:

   ```bash
   git pull
   SOPS_AGE_KEY_FILE=~/.config/sops/age/keys.txt scripts/private-data unlock
   ```

8. Move the installer's `/etc/nix/nix.custom.conf` aside. Determinate Nix
   leaves it behind with only its own comment header, and the Determinate
   nix-darwin module generates the same file from
   `determinateNix.customSettings`, so the first activation stops until the
   old copy is out of the way:

   ```bash
   sudo mv /etc/nix/nix.custom.conf /etc/nix/nix.custom.conf.before-nix-darwin
   ```

   Other Determinate installer files in `/etc`, such as `/etc/zshrc`,
   `/etc/zshenv`, `/etc/zprofile` and `/etc/bashrc`, need no such move:
   nix-darwin knows their installer hashes and replaces them.

9. Run the first switch. The flake uses pipe operators, which are still
   experimental and only enabled by the configuration about to be installed,
   so pass them through the environment, since `darwin-rebuild` overrides the
   equivalent command-line flag:

   ```bash
   sudo env NIX_CONFIG="extra-experimental-features = pipe-operators" \
     nix run nix-darwin#darwin-rebuild -- switch --flake .#kerberos
   ```

10. Create the Mac's SSH key with a passphrase, store the passphrase in the
    macOS keychain, and add the public key to GitHub:

    ```bash
    ssh-keygen -t ed25519 -C potb@kerberos -f ~/.ssh/id_ed25519
    ssh-add --apple-use-keychain ~/.ssh/id_ed25519
    cat ~/.ssh/id_ed25519.pub
    ```

    If the public key differs from the `kerberos` entry of `shared/keys.nix`,
    replace that entry on charon, commit, push and run `nh os switch .` there,
    so charon authorises the Mac. Back on the Mac:

    ```bash
    git remote set-url origin git@github.com:potb/config.git
    git pull
    ```

11. Join the tailnet with `tailscale up` from the Tailscale app.

12. Sign in the tools behind the herdr-app mods, whose keys sops already
    provides: `gh auth login`, `claude auth login` and `vercel login`. See
    [docs/herdr.md](docs/herdr.md#credentials).

13. Grant the macOS permissions activation cannot: Accessibility for
    AeroSpace, Karabiner, Raycast and LinearMouse, approval of the Karabiner
    driver extension, and Full Disk Access where a tool asks for it.

14. Install the git hooks:

    ```bash
    lefthook install
    ```

## Firmware updates (charon)

`services.fwupd.enable` covers devices published on the Linux Vendor Firmware
Service, such as the NVMe drive and peripherals:

```bash
fwupdmgr refresh
fwupdmgr get-updates
```

`hardware.cpu.intel.updateMicrocode` loads Intel CPU microcode at early boot,
ahead of whatever the BIOS shipped. On this machine that raises the revision
from `0x12b` (BIOS 1801) to `0x133`, which includes the Raptor Lake Vmin
degradation mitigation. Verify with `journalctl -k -b | grep microcode`.

The motherboard BIOS cannot be flashed from Linux. ASUS publishes only server
and workstation boards on LVFS, not consumer ROG STRIX models, and the board
exposes no UEFI capsule targets, so every entry under
`/sys/firmware/efi/esrt/entries/` has an empty `fw_class`. `fwupdmgr` will
never list the motherboard, which is expected rather than a misconfiguration.
Writing the SPI flash directly with `flashrom` is not a workaround either, as
the descriptor is locked on retail boards and forcing a write risks bricking
them. Use ASUS EZ Flash 3 from the firmware setup menu, or USB BIOS FlashBack
with the machine powered off.
