# Upstream warnings

`scripts/flake-check` treats every evaluation warning as a failure. That is
deliberate: a warning here is almost always a renamed option or a deprecation
that will become an error at the next input bump, and it should be fixed rather
than scrolled past.

Some warnings cannot be fixed at the source, because an input emits them about
its own configuration. Work around those in this repo instead of silencing
them, and record the workaround below. A workaround is acceptable only when all
of the following hold:

- the warning comes from an input, not from a module in this repo
- the option it names can be avoided without changing what the input does
- upstream has no released fix yet

Otherwise, fix the configuration instead. Remove each workaround once upstream
fixes the warning.

## Worked around in this repo

### `programs.rofi.font`

Stylix's rofi target still sets `programs.rofi.font`, which home-manager has
renamed to `programs.rofi.settings.font`. Stylix generates a toggle for each
argument a target uses, so `modules/gui/theme.nix` turns off only the font part
with `stylix.targets.rofi.fonts.enable = false` on every platform, since the
target emits the warning on darwin too, and `modules/gui/linux/rofi.nix` sets
`programs.rofi.settings.font` from `config.stylix.fonts` itself. Rofi keeps the
stylix colour theme.

Drop the workaround once stylix sets the new option name.
