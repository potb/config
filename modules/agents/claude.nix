{
  inputs,
  lib,
  ...
}: {
  nixos = {};

  darwin = {};

  home = {
    config,
    lib,
    pkgs,
    ...
  }: let
    homeDir = config.home.homeDirectory;
    withHomeDir = name: src:
      pkgs.runCommand name {} ''
        cp -r ${src} $out
        chmod -R u+w $out
        find $out -type f -exec sed -i "s|@HOME@|${homeDir}|g" {} +
      '';
    system = pkgs.stdenv.hostPlatform.system;
    llmAgents = inputs.llm-agents.packages.${system};
    isLinux = pkgs.stdenv.hostPlatform.isLinux;
    isDarwin = pkgs.stdenv.hostPlatform.isDarwin;
    jq = "${pkgs.jq}/bin/jq";

    settings = {
      model = "claude-opus-5-5";
      permissions.defaultMode = "auto";
      outputStyle = "Concise";
      autoCompactWindow = 400000;
      skipWorkflowUsageWarning = true;
      remoteControlAtStartup = true;
      inputNeededNotifEnabled = true;
      promptSuggestionEnabled = true;
      worktree.baseRef = "fresh";
      modelSettings = {
        claude-opus-5-5.effortLevel = "medium";
        claude-sonnet-5-5.effortLevel = "medium";
      };
      enableWorkflows = true;
      ultracode = true;
      tui = "fullscreen";
      theme = "light";
      agentPushNotifEnabled = true;
      hooks.PostToolUse = [
        {
          matcher = "Edit|MultiEdit|Write|Bash";
          hooks = [
            {
              type = "command";
              command = "${pkgs.python3}/bin/python3 ${./claude/hooks/comment-guard.py}";
              timeout = 10;
            }
          ];
        }
      ];
    };

    mcpServers =
      {
        agentmemory = {
          type = "stdio";
          command = "${pkgs.agentmemory}/bin/agentmemory";
          args = ["mcp"];
        };
        sentry = {
          type = "http";
          url = "https://mcp.sentry.dev/mcp";
        };
      }
      // lib.optionalAttrs (config.services ? costo-knowledge && config.services.costo-knowledge.enable) {
        knowledge = {
          type = "stdio";
          command = "${config.services.costo-knowledge.mcpPackage}/bin/costo-knowledge-mcp";
        };
      }
      // lib.optionalAttrs isLinux {
        desktop = {
          type = "stdio";
          command = "${pkgs.computer-use-linux}/bin/computer-use-linux";
          args = ["mcp"];
          env.YDOTOOL_SOCKET = "/run/ydotoold/socket";
        };
      }
      // lib.optionalAttrs isDarwin {
        desktop = {
          type = "stdio";
          command = "${pkgs.nodejs}/bin/npx";
          args = ["-y" "mac-mcp-server@0.1.3"];
        };
      };

    settingsFile = pkgs.writeText "claude-settings.json" (builtins.toJSON settings);
    mcpFile = pkgs.writeText "claude-mcp.json" (builtins.toJSON mcpServers);

    gatewayKeyExport = ''
      key_file="$HOME/.config/herdr-app/data/ai-spend/vercel.key"
      if [ -z "''${AI_GATEWAY_API_KEY:-}" ] && [ -r "$key_file" ]; then
        export AI_GATEWAY_API_KEY="$(cat "$key_file")"
      fi
    '';

    agentEnvFlags = lib.concatStringsSep " " (lib.mapAttrsToList (name: value: "--set-default ${lib.escapeShellArg name} ${lib.escapeShellArg value}") (lib.importJSON ./agent-env.json));

    claudeCode = pkgs.symlinkJoin {
      name = "claude-code-${llmAgents.claude-code.version}";
      paths = [llmAgents.claude-code];
      nativeBuildInputs = [pkgs.makeWrapper];
      postBuild = ''
        wrapProgram $out/bin/claude --run ${lib.escapeShellArg gatewayKeyExport} ${agentEnvFlags}
      '';
    };

    claudeSkills = pkgs.runCommand "claude-skills" {} ''
      cp -r ${withHomeDir "claude-skills-local" ./claude/skills} $out
      chmod -R u+w $out
      cp -r ${pkgs.agentmemory}/lib/node_modules/@agentmemory/agentmemory/plugin/skills/. $out/
    '';
  in {
    home.packages = [
      claudeCode
      (
        if isLinux
        then
          llmAgents.claude-desktop.override {
            commandLineArgs = "--password-store=gnome-libsecret";
          }
        else llmAgents.claude-desktop
      )
    ];

    home.file.".claude/CLAUDE.md".source = ./claude/CLAUDE.md;
    home.file.".claude/skills" = {
      source = claudeSkills;
      recursive = true;
    };
    home.file.".claude/workflows" = {
      source = withHomeDir "claude-workflows" ./claude/workflows;
      recursive = true;
    };

    home.activation.claudeSettings = lib.hm.dag.entryAfter ["writeBoundary"] ''
      dest="$HOME/.claude/settings.json"
      run mkdir -p "$HOME/.claude"
      if [ -f "$dest" ] && [ ! -L "$dest" ]; then
        tmp="$(mktemp)"
        ${jq} -s '.[1].hooks as $hooks | .[0] * .[1] | .hooks = $hooks | .modelSettings |= ((. // {}) | with_entries(.value |= del(.autoCompactWindow)))' "$dest" ${settingsFile} > "$tmp" && run install -m 0644 "$tmp" "$dest"
        rm -f "$tmp"
      else
        run rm -f "$dest"
        run install -m 0644 ${settingsFile} "$dest"
      fi
    '';

    home.activation.claudeMcp = lib.hm.dag.entryAfter ["writeBoundary"] ''
      dest="$HOME/.claude.json"
      [ -f "$dest" ] || echo '{}' > "$dest"
      tmp="$(mktemp)"
      ${jq} --slurpfile mcp ${mcpFile} '.mcpServers = $mcp[0]' "$dest" > "$tmp" && run install -m 0600 "$tmp" "$dest"
      rm -f "$tmp"
    '';
  };
}
