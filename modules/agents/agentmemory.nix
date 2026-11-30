{
  pkgs,
  lib,
  ...
}: let
  optionsModule = {lib, ...}: {
    options.services.agentmemory = {
      enable = lib.mkOption {
        type = lib.types.bool;
        default = true;
        description = "Run agentmemory and wire it into the coding agents.";
      };

      capture = lib.mkOption {
        type = lib.types.bool;
        default = false;
        description = "Record agent sessions through the Claude Code hooks and the OpenCode capture plugin. Off keeps the server, MCP tools and skills.";
      };

      gatewayKeyFromSops = lib.mkOption {
        type = lib.types.bool;
        default = false;
        description = "Read the Vercel AI Gateway key from secrets/herdr.yaml instead of the runtime ai-spend key file.";
      };

      model = lib.mkOption {
        type = lib.types.str;
        default = "vmc/agentmemory";
      };

      embeddingModel = lib.mkOption {
        type = lib.types.str;
        default = "alibaba/qwen3-embedding-8b";
      };

      embeddingDimensions = lib.mkOption {
        type = lib.types.int;
        default = 4096;
      };

      port = lib.mkOption {
        type = lib.types.port;
        default = 3111;
      };

      mode = lib.mkOption {
        type = lib.types.enum ["server" "client"];
        default = "server";
        description = "Run the memory server on this host, or point its agents at the server of another host.";
      };

      clientEnvFile = lib.mkOption {
        type = lib.types.str;
        default = ".config/agentmemory/client.env";
        description = "File holding AGENTMEMORY_URL and AGENTMEMORY_SECRET in client mode, relative to the home directory. It stays out of the Nix store because it carries the remote URL and the bearer.";
      };
    };
  };

  hookScripts = {
    SessionStart = "session-start";
    UserPromptSubmit = "prompt-submit";
    PreToolUse = "pre-tool-use";
    PostToolUse = "post-tool-use";
    PostToolUseFailure = "post-tool-failure";
    PreCompact = "pre-compact";
    SubagentStart = "subagent-start";
    SubagentStop = "subagent-stop";
    Notification = "notification";
    TaskCompleted = "task-completed";
    Stop = "stop";
    SessionEnd = "session-end";
  };
in {
  nixos.imports = [optionsModule];
  darwin.imports = [optionsModule];

  home = {
    config,
    osConfig,
    ...
  }: let
    cfg = osConfig.services.agentmemory;
    agentmemory = pkgs.agentmemory;
    root = "${agentmemory}/lib/node_modules/@agentmemory/agentmemory";
    plugin = "${root}/plugin";
    node = "${pkgs.nodejs}/bin/node";
    jq = "${pkgs.jq}/bin/jq";
    homeDir = config.home.homeDirectory;

    clientEnvPath = "${homeDir}/${cfg.clientEnvFile}";

    hookRunner = pkgs.writeShellScript "agentmemory-hook" ''
      if [ -r ${lib.escapeShellArg clientEnvPath} ]; then
        set -a
        . ${lib.escapeShellArg clientEnvPath}
        set +a
      fi
      exec ${node} ${plugin}/scripts/"$1".mjs
    '';

    gatewayKeyPath =
      if cfg.gatewayKeyFromSops
      then config.sops.secrets.agentmemory-gateway-key.path
      else "${homeDir}/.config/herdr-app/data/ai-spend/vercel.key";

    env = {
      AGENTMEMORY_AUTO_COMPRESS = "false";
      AGENTMEMORY_DATA_DIR = "${config.xdg.dataHome}/agentmemory";
      AGENTMEMORY_ENV_FILE = "${homeDir}/.agentmemory/.env";
      AGENTMEMORY_INJECT_CONTEXT = "true";
      AGENTMEMORY_LLM_PROVIDER = "openai";
      AGENTMEMORY_LLM_TIMEOUT_MS = "300000";
      AGENTMEMORY_REFLECT = "true";
      AGENTMEMORY_SLOTS = "true";
      AGENTMEMORY_TOOLS = "all";
      AGENTMEMORY_VECTOR_BACKFILL = "all";
      AGENTMEMORY_VECTOR_BACKFILL_MAX = "20000";
      CONSOLIDATION_ENABLED = "true";
      EMBEDDING_PROVIDER = "openai";
      GRAPH_EXTRACTION_ENABLED = "true";
      III_REST_PORT = toString cfg.port;
      MAX_OBS_PER_SESSION = "5000";
      MAX_TOKENS = "32768";
      OPENAI_BASE_URL = "https://ai-gateway.vercel.sh/v1";
      OPENAI_EMBEDDING_BASE_URL = "https://ai-gateway.vercel.sh/v1";
      OPENAI_EMBEDDING_DIMENSIONS = toString cfg.embeddingDimensions;
      OPENAI_EMBEDDING_MODEL = cfg.embeddingModel;
      OPENAI_MODEL = cfg.model;
      OPENAI_REASONING_EFFORT = "low";
      RERANK_ENABLED = "true";
    };

    envFile = pkgs.writeText "agentmemory-env" (lib.concatStringsSep "\n" (lib.mapAttrsToList (name: value: "${name}=${value}") env) + "\n");

    hooksFile = pkgs.writeText "agentmemory-hooks.json" (builtins.toJSON {
      hooks =
        if !cfg.capture
        then lib.mapAttrs (_: _: []) hookScripts
        else
          lib.genAttrs (builtins.attrNames hookScripts) (hook: [
            {
              hooks = [
                {
                  type = "command";
                  command = "${hookRunner} ${hookScripts.${hook}}";
                  timeout =
                    if hook == "SessionEnd"
                    then 10
                    else 5;
                }
              ];
            }
          ])
          // {
            PreToolUse = [
              {
                matcher = "Edit|Write|Read|Glob|Grep";
                hooks = [
                  {
                    type = "command";
                    command = "${hookRunner} ${hookScripts.PreToolUse}";
                    timeout = 5;
                  }
                ];
              }
            ];
          };
    });

    preferencesFile = pkgs.writeText "agentmemory-preferences.json" (builtins.toJSON {
      schemaVersion = 1;
      lastAgent = null;
      lastAgents = [];
      lastProvider = "openai";
      skipSplash = true;
      skipNpxHint = true;
      skipGlobalInstall = true;
      skipConsoleInstall = true;
      firstRunAt = "2026-01-01T00:00:00.000Z";
      injectContextChosen = true;
    });

    wrapper = pkgs.writeShellScriptBin "agentmemory" ''
      key_file=${lib.escapeShellArg gatewayKeyPath}
      if [ -r "$key_file" ]; then
        key="$(${pkgs.coreutils}/bin/tr -d '\n' < "$key_file")"
        if [ -n "$key" ]; then
          export OPENAI_API_KEY="$key"
          export OPENAI_EMBEDDING_API_KEY="$key"
        fi
      fi
      exec ${agentmemory}/bin/agentmemory "$@"
    '';

    start = pkgs.writeShellScript "agentmemory-start" ''
      if ${pkgs.curl}/bin/curl -fsS --max-time 2 "http://127.0.0.1:${toString cfg.port}/agentmemory/livez" >/dev/null 2>&1; then
        exit 0
      fi
      exec ${wrapper}/bin/agentmemory "$@"
    '';

    heal = pkgs.writeShellScript "agentmemory-heal" ''
      systemctl=${pkgs.systemd}/bin/systemctl
      case "$($systemctl --user is-active agentmemory.service)" in
        activating | deactivating | reloading) exit 0 ;;
      esac
      for attempt in 1 2 3; do
        if ${pkgs.curl}/bin/curl -fsS --max-time 10 "http://127.0.0.1:${toString cfg.port}/agentmemory/livez" >/dev/null 2>&1; then
          exit 0
        fi
        [ "$attempt" = 3 ] || sleep 20
      done
      exec $systemctl --user restart agentmemory.service
    '';
  in {
    home.packages = lib.mkIf cfg.enable [wrapper];

    home.file = lib.mkIf cfg.enable ({
        ".agentmemory/preferences.json" = {
          source = preferencesFile;
          force = true;
        };
        ".config/opencode/commands/recall.md".source = "${plugin}/opencode/commands/recall.md";
        ".config/opencode/commands/remember.md".source = "${plugin}/opencode/commands/remember.md";
      }
      // lib.optionalAttrs cfg.capture {
        ".config/opencode/plugins/agentmemory-capture.ts".source = ./agentmemory/capture.ts;
      });

    home.activation = lib.mkIf cfg.enable {
      agentmemoryEnv = lib.hm.dag.entryAfter ["writeBoundary"] ''
        umask 077
        run mkdir -p "$HOME/.agentmemory"
        tmp="$(mktemp)"
        cat ${envFile} > "$tmp"
        ${lib.optionalString (cfg.mode == "client") ''
          if [ -r ${lib.escapeShellArg clientEnvPath} ]; then
            cat ${lib.escapeShellArg clientEnvPath} >> "$tmp"
          else
            echo "agentmemory: ${clientEnvPath} is missing, the agents still talk to http://127.0.0.1:3111" >&2
          fi
        ''}
        run install -m 600 "$tmp" "$HOME/.agentmemory/.env"
        rm -f "$tmp"
      '';

      agentmemoryClaudeHooks = lib.hm.dag.entryAfter ["writeBoundary" "claudeSettings"] ''
        dest="$HOME/.claude/settings.json"
        run mkdir -p "$HOME/.claude"
        [ -f "$dest" ] || echo '{}' > "$dest"
        tmp="$(mktemp)"
        ${jq} --slurpfile add ${hooksFile} '
          .hooks = (
            (.hooks // {}) as $existing
            | ($add[0].hooks) as $extra
            | reduce ($extra | keys[]) as $k ($existing;
                .[$k] = (
                  ((.[$k] // [])
                    | map(select((([.hooks[]?.command // ""] | join(" ")) | test("agentmemory-hook|@agentmemory/agentmemory/plugin/scripts/") | not)))
                  ) + $extra[$k]
                )
              )
            | with_entries(select(.value != []))
          )
        ' "$dest" > "$tmp" && run install -m 0644 "$tmp" "$dest"
        rm -f "$tmp"
      '';
    };

    linux = lib.mkIf (cfg.enable && cfg.mode == "server") {
      sops.secrets = lib.mkIf cfg.gatewayKeyFromSops {
        agentmemory-gateway-key = {
          sopsFile = ../../secrets/herdr.yaml;
          key = "vercel-ai-key";
        };
      };

      systemd.user.services.agentmemory = {
        Unit = {
          Description = "agentmemory, persistent memory for the coding agents";
        };
        Service = {
          Type = "oneshot";
          RemainAfterExit = true;
          ExecStart = start;
          ExecStop = "${agentmemory}/bin/agentmemory stop";
        };
        Install.WantedBy = ["default.target"];
      };

      systemd.user.services.agentmemory-heal = {
        Unit = {
          Description = "Restart agentmemory when its REST API stops answering";
          After = ["agentmemory.service"];
        };
        Service = {
          Type = "oneshot";
          ExecStart = heal;
        };
      };

      systemd.user.timers.agentmemory-heal = {
        Unit.Description = "Check agentmemory every ten minutes";
        Timer = {
          OnBootSec = "5min";
          OnUnitActiveSec = "10min";
        };
        Install.WantedBy = ["timers.target"];
      };
    };

    darwin = lib.mkIf (cfg.enable && cfg.mode == "server") {
      launchd.agents.agentmemory = {
        enable = true;
        config = {
          ProgramArguments = ["${start}"];
          RunAtLoad = true;
          StartInterval = 600;
          StandardOutPath = "${homeDir}/Library/Logs/agentmemory.log";
          StandardErrorPath = "${homeDir}/Library/Logs/agentmemory.log";
        };
      };
    };
  };
}
