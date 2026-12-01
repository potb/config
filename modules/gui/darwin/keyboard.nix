{
  pkgs,
  lib,
  ...
}: let
  aerospaceChord = {
    key_code = "left_control";
    modifiers = ["left_command" "left_option"];
  };

  swap = from: to: {
    type = "basic";
    from = {
      key_code = from;
      modifiers.optional = ["any"];
    };
    to = [{key_code = to;}];
  };

  rules = [
    {
      description = "Caps lock held is the AeroSpace chord, tapped alone it is escape";
      manipulators = [
        {
          type = "basic";
          from = {
            key_code = "caps_lock";
            modifiers.optional = ["any"];
          };
          to = [aerospaceChord];
          to_if_alone = [{key_code = "escape";}];
          parameters."basic.to_if_alone_timeout_milliseconds" = 200;
        }
      ];
    }
    {
      description = "Right command and right option trade places, so the qwerty-fr accents sit next to the space bar";
      manipulators = [
        (swap "right_command" "right_option")
        (swap "right_option" "right_command")
      ];
    }
  ];

  retiredRuleDescriptions = [
    "Left option drives AeroSpace, right option keeps typing qwerty-fr"
    "Right command is a plain alt in the terminal, never an AeroSpace chord or an accent"
    "Left option plus an AeroSpace key sends the AeroSpace chord, right option keeps typing qwerty-fr"
  ];

  karabinerRules = pkgs.writeText "keyboard.json" (builtins.toJSON {
    title = "Kerberos keyboard";
    inherit rules;
  });

  jq = lib.getExe pkgs.jq;
in {
  nixos = {};
  darwin = {};

  home.darwin = {config, ...}: let
    karabinerDir = "${config.xdg.configHome}/karabiner";

    mergeKarabinerRules = pkgs.writeShellScript "karabiner-merge-keyboard-rules" ''
      set -euo pipefail

      config="${karabinerDir}/karabiner.json"
      rule=${karabinerRules}
      retired='${builtins.toJSON retiredRuleDescriptions}'

      if [ ! -e "$config" ]; then
        ${jq} -n --slurpfile rule "$rule" '{
          profiles: [{
            name: "Default profile",
            selected: true,
            virtual_hid_keyboard: {keyboard_type_v2: "ansi"},
            complex_modifications: {rules: $rule[0].rules},
          }],
        }' > "$config"
        exit 0
      fi

      merged=$(${jq} --slurpfile rule "$rule" --argjson retired "$retired" '
        .profiles |= map(
          .complex_modifications.rules = (
            ((.complex_modifications.rules // []) | map(select(
              .description as $existing
              | ($rule[0].rules | map(.description) + $retired | index($existing)) == null
            )))
            + $rule[0].rules
          )
        )
      ' "$config")

      if [ "$merged" != "$(cat "$config")" ]; then
        printf '%s\n' "$merged" > "$config"
      fi
    '';
  in {
    home.activation.karabinerRules = lib.hm.dag.entryAfter ["writeBoundary"] ''
      run mkdir -p ${karabinerDir}/assets/complex_modifications
      run rm -f ${karabinerDir}/assets/complex_modifications/aerospace.json
      run install -m 644 ${karabinerRules} ${karabinerDir}/assets/complex_modifications/keyboard.json
      run ${mergeKarabinerRules}
    '';
  };
}
