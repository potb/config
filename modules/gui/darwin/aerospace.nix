{lib, ...}: let
  mod = "ctrl-cmd-alt";

  workspaces = map toString (lib.range 1 9) ++ ["0"];
  workspaceBindings = lib.listToAttrs (
    lib.concatMap (workspace: [
      (lib.nameValuePair "${mod}-${workspace}" "workspace ${workspace}")
      (lib.nameValuePair "${mod}-shift-${workspace}" "move-node-to-workspace ${workspace}")
    ])
    workspaces
  );

  focusBindings = lib.listToAttrs (
    lib.concatMap (direction: [
      (lib.nameValuePair "${mod}-${direction}" "focus ${direction}")
      (lib.nameValuePair "${mod}-shift-${direction}" "move ${direction}")
    ])
    ["left" "right" "up" "down"]
  );

  launchBindings = {
    "${mod}-enter" = "exec-and-forget open -na Ghostty";
    "${mod}-p" = "exec-and-forget open -a Raycast";
    "${mod}-w" = "exec-and-forget open -a 'Google Chrome'";
  };

  # hy3 groups windows explicitly, where AeroSpace reaches the same
  # arrangement by reorienting the container the focused window sits in, so
  # these commands read differently from their Hyprland counterparts.
  layoutBindings = {
    "${mod}-backspace" = "close";
    "${mod}-f" = "fullscreen";
    "${mod}-space" = "layout floating tiling";
    # AeroSpace refuses to load a config that pairs `split` with the flatten
    # normalization enabled above, because flattening undoes the container
    # the split creates. Setting the orientation of the container the window
    # already sits in survives normalization and arranges the same way.
    "${mod}-h" = "layout h_tiles";
    "${mod}-v" = "layout v_tiles";
    "${mod}-t" = "layout tiles accordion";
    "${mod}-s" = "layout horizontal vertical";
    "${mod}-tab" = "workspace-back-and-forth";
  };

  bindings =
    workspaceBindings
    // focusBindings
    // launchBindings
    // layoutBindings;
in {
  nixos = {};

  darwin = {
    services.aerospace = {
      enable = true;

      settings = {
        config-version = 2;
        persistent-workspaces = workspaces;

        enable-normalization-flatten-containers = true;
        enable-normalization-opposite-orientation-for-nested-containers = true;

        default-root-container-layout = "tiles";
        default-root-container-orientation = "auto";

        # Hiding an app leaves macOS focused on a window the layout can no
        # longer show.
        automatically-unhide-macos-hidden-apps = true;

        gaps = {
          inner = {
            horizontal = 10;
            vertical = 10;
          };
          outer = {
            left = 5;
            right = 5;
            top = 5;
            bottom = 5;
          };
        };

        mode.main.binding = bindings;
      };
    };

    # Colours come from stylix, which themes this module already.
    services.jankyborders = {
      enable = true;
      style = "round";
      width = 4.0;
      hidpi = true;
    };
  };
}
