{
  pkgs,
  lib,
  ...
}: let
  whisperModels = ["large-v3" "large-v3-turbo"];
  whisperDevices = ["vulkan" "cpu"];
  optionsModule = {
    lib,
    pkgs,
    ...
  }: {
    options.services.meeting-notes = {
      enable = lib.mkOption {
        type = lib.types.bool;
        default = true;
      };
      diarization = {
        enable = lib.mkOption {
          type = lib.types.bool;
          default = pkgs.stdenv.hostPlatform.isLinux;
        };
        threads = lib.mkOption {
          type = lib.types.ints.positive;
          default = 4;
        };
        maxDelayMinutes = lib.mkOption {
          type = lib.types.ints.unsigned;
          default = 180;
        };
      };
      owner = lib.mkOption {
        type = lib.types.str;
        default = "Peïo";
      };
      backend = lib.mkOption {
        type = lib.types.enum ["native" "screenpipe"];
        default = "native";
      };
      model = lib.mkOption {
        type = lib.types.enum whisperModels;
        default = "large-v3";
      };
      benchModels = lib.mkOption {
        type = lib.types.listOf (lib.types.enum whisperModels);
        default = [];
      };
      live = lib.mkOption {
        type = lib.types.bool;
        default = false;
      };
      liveMode = lib.mkOption {
        type = lib.types.enum ["thread" "worker"];
        default = "thread";
      };
      liveDevice = lib.mkOption {
        type = lib.types.enum whisperDevices;
        default = "vulkan";
      };
      liveThreads = lib.mkOption {
        type = lib.types.ints.positive;
        default = 4;
      };
      asrDevice = lib.mkOption {
        type = lib.types.enum whisperDevices;
        default = "vulkan";
      };
      asrThreads = lib.mkOption {
        type = lib.types.ints.positive;
        default = 4;
      };
      micFloorDb = lib.mkOption {
        type = lib.types.float;
        default = -42.0;
      };
      notesModel = lib.mkOption {
        type = lib.types.str;
        default = "claude-agent/sonnet";
      };
      contextCommand = lib.mkOption {
        type = lib.types.nullOr lib.types.str;
        default = null;
      };
      finishedCommand = lib.mkOption {
        type = lib.types.nullOr lib.types.str;
        default = null;
      };
      ocrLanguages = lib.mkOption {
        type = lib.types.listOf lib.types.str;
        default = ["eng" "fra"];
      };
      ocrEngine = lib.mkOption {
        type = lib.types.enum ["tesseract" "rapidocr" "rapidocr-gpu"];
        default = "tesseract";
      };
      ocrThreads = lib.mkOption {
        type = lib.types.ints.positive;
        default = 4;
      };
      captureSeconds = lib.mkOption {
        type = lib.types.ints.positive;
        default = 300;
      };
      captureFormat = lib.mkOption {
        type = lib.types.enum ["webp" "png"];
        default = "webp";
      };
      ocrGate = lib.mkOption {
        type = lib.types.enum ["off" "on"];
        default = "off";
      };
      ocrGateSettings = {
        edgeMin = lib.mkOption {
          type = lib.types.float;
          default = 0.085;
        };
        cueEdgeMin = lib.mkOption {
          type = lib.types.float;
          default = 0.05;
        };
        whiteMin = lib.mkOption {
          type = lib.types.float;
          default = 0.25;
        };
        cropTop = lib.mkOption {
          type = lib.types.float;
          default = 0.085;
        };
        cropBottom = lib.mkOption {
          type = lib.types.float;
          default = 0.915;
        };
        sampleSeconds = lib.mkOption {
          type = lib.types.ints.positive;
          default = 30;
        };
        holdSeconds = lib.mkOption {
          type = lib.types.ints.positive;
          default = 20;
        };
        shareLabel = lib.mkOption {
          type = lib.types.nullOr lib.types.str;
          default = null;
        };
        transcriptCue = lib.mkOption {
          type = lib.types.nullOr lib.types.str;
          default = null;
        };
      };
      screenTerms = lib.mkOption {
        type = lib.types.bool;
        default = false;
      };
      language = lib.mkOption {
        type = lib.types.str;
        default = "fr";
      };
      retentionDays = lib.mkOption {
        type = lib.types.nullOr lib.types.ints.positive;
        default = 7;
      };
      minMinutes = lib.mkOption {
        type = lib.types.int;
        default = 5;
      };
      ignoreApps = lib.mkOption {
        type = lib.types.listOf lib.types.str;
        default = [];
      };
      micSource = lib.mkOption {
        type = lib.types.str;
        default = "";
      };
      monitorSource = lib.mkOption {
        type = lib.types.str;
        default = "";
      };
      glossaryRepo = lib.mkOption {
        type = lib.types.str;
        default = "projects/potb/config";
      };
      privateData = lib.mkOption {
        type = lib.types.bool;
        default = false;
      };
      slack = {
        enable = lib.mkOption {
          type = lib.types.bool;
          default = false;
        };
        postTo = lib.mkOption {
          type = lib.types.enum ["dm" "channel"];
          default = "dm";
        };
        channelId = lib.mkOption {
          type = lib.types.str;
          default = "";
        };
        userId = lib.mkOption {
          type = lib.types.str;
          default = "";
        };
      };
    };
  };
in {
  nixos.imports = [optionsModule];
  darwin.imports = [optionsModule];

  home = {
    config,
    osConfig,
    ...
  }: let
    cfg = osConfig.services.meeting-notes;
    gate = cfg.ocrGateSettings;
    workerMode = cfg.enable && pkgs.stdenv.hostPlatform.isLinux && cfg.liveMode == "worker";
    gpuOcr = cfg.enable && pkgs.stdenv.hostPlatform.isLinux && cfg.ocrEngine == "rapidocr-gpu";
    ocrServer = "${pkgs.meeting-notes}/${pkgs.python3.sitePackages}/meeting_notes/ocr_server.py";
    homeDir = config.home.homeDirectory;
    dataDir = "${homeDir}/.local/share/meeting-notes";
    profileBin = "/etc/profiles/per-user/${config.home.username}/bin";
    flag = value:
      if value
      then "1"
      else "0";
    whisperPkg =
      if pkgs.stdenv.hostPlatform.isLinux
      then pkgs.whisper-cpp-vulkan
      else pkgs.whisper-cpp;
    whisper = "${whisperPkg}/bin/whisper-cli";
    meetingNotes = lib.getExe' pkgs.meeting-notes "meeting-notes";
    slackSecret = ../../secrets/meeting-notes.yaml;
    slackSops = pkgs.stdenv.hostPlatform.isLinux && cfg.slack.enable && builtins.pathExists slackSecret;
    slackTokenPath = "${homeDir}/.config/meeting-notes/slack-bot-token";
    slackUserPath = "${homeDir}/.config/meeting-notes/slack-user-id";
    slackChannelPath = "${homeDir}/.config/meeting-notes/slack-channel-id";
    privateSecret = ../../secrets/private.yaml;
    privateSops = pkgs.stdenv.hostPlatform.isLinux && cfg.privateData && builtins.pathExists privateSecret;
    privateGlossary = cfg.privateData && cfg.glossaryRepo != "";
    privateFile = key: name: {
      sopsFile = privateSecret;
      inherit key;
      path = "${dataDir}/${name}";
    };
    environment =
      {
        MEETING_NOTES_DATA_DIR = dataDir;
        MEETING_NOTES_MEETINGS_DIR = meetingsDir;
        MEETING_NOTES_BACKEND = cfg.backend;
        MEETING_NOTES_LIVE = flag cfg.live;
        MEETING_NOTES_LIVE_MODE = cfg.liveMode;
        MEETING_NOTES_LIVE_DEVICE = cfg.liveDevice;
        MEETING_NOTES_LIVE_THREADS = toString cfg.liveThreads;
        MEETING_NOTES_ASR_DEVICE = cfg.asrDevice;
        MEETING_NOTES_ASR_THREADS = toString cfg.asrThreads;
        MEETING_NOTES_MIC_FLOOR_DB = toString cfg.micFloorDb;
        MEETING_NOTES_LANGUAGE = cfg.language;
        MEETING_NOTES_OWNER = cfg.owner;
        MEETING_NOTES_WHISPER = whisper;
        MEETING_NOTES_MODEL = "${pkgs.meeting-notes-models.${cfg.model}}";
        MEETING_NOTES_MODELS =
          lib.concatMapStringsSep ","
          (name: "${name}=${pkgs.meeting-notes-models.${name}}")
          (lib.unique ([cfg.model] ++ cfg.benchModels));
        MEETING_NOTES_VAD_MODEL = "${pkgs.meeting-notes-models.silero-vad}";
        MEETING_NOTES_VAD_BIN = "${whisperPkg}/bin/whisper-vad-speech-segments";
        MEETING_NOTES_DIARIZATION = flag cfg.diarization.enable;
        MEETING_NOTES_DIARIZATION_THREADS = toString cfg.diarization.threads;
        MEETING_NOTES_DIARIZATION_MAX_DELAY = toString cfg.diarization.maxDelayMinutes;
        MEETING_NOTES_FFMPEG = lib.getExe pkgs.ffmpeg;
        MEETING_NOTES_OPENCODE = "${profileBin}/opencode";
        MEETING_NOTES_NOTES_MODEL = cfg.notesModel;
        MEETING_NOTES_TESSERACT = lib.getExe (pkgs.tesseract5.override {enableLanguages = cfg.ocrLanguages;});
        MEETING_NOTES_OCR_LANGUAGES = lib.concatStringsSep "+" cfg.ocrLanguages;
        MEETING_NOTES_OCR_ENGINE = cfg.ocrEngine;
        MEETING_NOTES_OCR_THREADS = toString cfg.ocrThreads;
        MEETING_NOTES_CAPTURE_SECONDS = toString cfg.captureSeconds;
        MEETING_NOTES_CAPTURE_FORMAT = cfg.captureFormat;
        MEETING_NOTES_CWEBP = lib.getExe' pkgs.libwebp "cwebp";
        MEETING_NOTES_OCR_GATE = cfg.ocrGate;
        MEETING_NOTES_OCR_GATE_EDGE_MIN = toString gate.edgeMin;
        MEETING_NOTES_OCR_GATE_CUE_EDGE_MIN = toString gate.cueEdgeMin;
        MEETING_NOTES_OCR_GATE_WHITE_MIN = toString gate.whiteMin;
        MEETING_NOTES_OCR_GATE_CROP_TOP = toString gate.cropTop;
        MEETING_NOTES_OCR_GATE_CROP_BOTTOM = toString gate.cropBottom;
        MEETING_NOTES_OCR_GATE_SAMPLE_SECONDS = toString gate.sampleSeconds;
        MEETING_NOTES_OCR_GATE_HOLD_SECONDS = toString gate.holdSeconds;
        MEETING_NOTES_SCREEN_TERMS = flag cfg.screenTerms;
        MEETING_NOTES_RETENTION_DAYS =
          if cfg.retentionDays == null
          then "never"
          else toString cfg.retentionDays;
        MEETING_NOTES_MIN_MINUTES = toString cfg.minMinutes;
        MEETING_NOTES_IGNORE_APPS = lib.concatStringsSep "," cfg.ignoreApps;
        MEETING_NOTES_MIC_SOURCE = cfg.micSource;
        MEETING_NOTES_MONITOR_SOURCE = cfg.monitorSource;
        MEETING_NOTES_SLACK = flag cfg.slack.enable;
        MEETING_NOTES_SLACK_POST_TO = cfg.slack.postTo;
        MEETING_NOTES_SLACK_CHANNEL = cfg.slack.channelId;
        MEETING_NOTES_SLACK_USER = cfg.slack.userId;
        MEETING_NOTES_GLOSSARY_REPO =
          if cfg.glossaryRepo == ""
          then ""
          else "${homeDir}/${cfg.glossaryRepo}";
        MEETING_NOTES_SCREENPIPE_URL = "http://127.0.0.1:3030";
        MEETING_NOTES_AUDIO_DIR =
          if cfg.backend == "native"
          then "${dataDir}/audio"
          else "${homeDir}/.screenpipe/data";
      }
      // lib.optionalAttrs cfg.diarization.enable {
        MEETING_NOTES_SPEAKER_MODEL = "${pkgs.meeting-notes-models.wespeaker-resnet34}";
        MEETING_NOTES_DIARIZATION_VAD_MODEL = "${pkgs.meeting-notes-models.silero-vad-onnx}";
      }
      // lib.optionalAttrs (cfg.contextCommand != null) {
        MEETING_NOTES_CONTEXT_COMMAND = cfg.contextCommand;
      }
      // lib.optionalAttrs (cfg.finishedCommand != null) {
        MEETING_NOTES_FINISHED_COMMAND = cfg.finishedCommand;
      }
      // lib.optionalAttrs (gate.shareLabel != null) {
        MEETING_NOTES_OCR_GATE_SHARE_LABEL = gate.shareLabel;
      }
      // lib.optionalAttrs (gate.transcriptCue != null) {
        MEETING_NOTES_OCR_GATE_TRANSCRIPT_CUE = gate.transcriptCue;
      }
      // lib.optionalAttrs (cfg.ocrEngine == "rapidocr") {
        MEETING_NOTES_RAPIDOCR_PYTHON = "${pkgs.python3.withPackages (ps: [ps.rapidocr])}/bin/python3";
      }
      // lib.optionalAttrs slackSops {
        MEETING_NOTES_SLACK_TOKEN_FILE = slackTokenPath;
        MEETING_NOTES_SLACK_USER_FILE = slackUserPath;
        MEETING_NOTES_SLACK_CHANNEL_FILE = slackChannelPath;
      }
      // lib.optionalAttrs (cfg.backend == "screenpipe") {
        MEETING_NOTES_SCREENPIPE = lib.getExe' pkgs.screenpipe "screenpipe";
      };
    servicePath = lib.concatStringsSep ":" (
      [profileBin]
      ++ map (p: "${lib.getBin p}/bin") [
        pkgs.pipewire
        pkgs.pulseaudio
        pkgs.hyprland
        pkgs.grim
        pkgs.libnotify
        pkgs.util-linux
        pkgs.coreutils
        pkgs.ffmpeg
        pkgs.curl
      ]
    );
    launchdPath = "${profileBin}:/usr/bin:/bin:/usr/sbin:/sbin";
    shared = name: "${pkgs.meeting-notes}/share/meeting-notes/${name}";
    meetingsDir = "${homeDir}/Meetings";
    rule = effect: action: resource: {inherit action resource effect;};
    rules = effect: action: map (rule effect action);
    opencodeSettings = {
      "$schema" = "https://opencode.ai/config.json";
      snapshots = false;
      policies = [
        (rule "deny" "mcp.use" "*")
        (rule "deny" "skill.use" "*")
        (rule "deny" "websearch.use" "*")
      ];
      agents.meeting-notes = {
        description = "Turns fetched meeting transcripts into notes";
        mode = "primary";
        permissions =
          [(rule "deny" "*" "*")]
          ++ rules "allow" "read" ["*"]
          ++ rules "deny" "read" ["/*"]
          ++ rules "allow" "read" [dataDir "${dataDir}/*" meetingsDir "${meetingsDir}/*"]
          ++ [
            (rule "allow" "glob" "*")
            (rule "allow" "grep" "*")
            (rule "allow" "edit" "*")
            (rule "allow" "external_directory" "${meetingsDir}/*")
            (rule "allow" "shell" "meeting-notes pending")
            (rule "allow" "shell" "meeting-notes finish *")
            (rule "allow" "shell" "meeting-notes transcript *")
            (rule "allow" "shell" "meeting-notes context-wait *")
            (rule "allow" "subagent" "meeting-notes-transcript")
          ]
          ++ rules "deny" "read" [
            "*.png"
            "*.jpg"
            "*.webp"
            "*.ppm"
            "*.npz"
            "*.env"
            "*.env.*"
            "voices"
            "voices/*"
            "*/voices"
            "*/voices/*"
          ]
          ++ rules "deny" "edit" [
            "voices"
            "voices/*"
            "*/voices"
            "*/voices/*"
            "*opencode.json"
            "*opencode.jsonc"
            "*.opencode/*"
            "*.ignore"
            "*AGENTS.md"
            "*CLAUDE.md"
            "pipe.md"
            "glossary.md"
            "company"
            "*transcript.txt"
            "*transcript.md"
            "*meta.json"
            "*context.md"
          ]
          ++ rules "deny" "shell" ["*--allow-sides*"];
      };
      agents.meeting-notes-context = {
        description = "Builds the context brief of a meeting from the knowledge index";
        mode = "primary";
        permissions =
          [(rule "deny" "*" "*")]
          ++ rules "allow" "read" ["*"]
          ++ rules "deny" "read" ["/*"]
          ++ rules "allow" "read" [dataDir "${dataDir}/*" meetingsDir "${meetingsDir}/*"]
          ++ [
            (rule "allow" "glob" "*")
            (rule "allow" "grep" "*")
            (rule "allow" "external_directory" "${meetingsDir}/*")
          ]
          ++ lib.optionals (cfg.contextCommand != null) [
            (rule "allow" "shell" cfg.contextCommand)
            (rule "allow" "shell" "${cfg.contextCommand} *")
          ]
          ++ rules "allow" "edit" ["work/*/context.md" "${dataDir}/work/*/context.md"]
          ++ rules "deny" "read" [
            "*.png"
            "*.jpg"
            "*.webp"
            "*.ppm"
            "*.npz"
            "*.env"
            "*.env.*"
            "voices"
            "voices/*"
            "*/voices"
            "*/voices/*"
          ]
          ++ rules "deny" "shell" ["*;*" "*&&*" "*|*" "*>*" "*<*" "*`*" "*$(*"];
      };
      agents.meeting-notes-transcript = {
        description = "Rewrites one part of a meeting transcript, corrected, into one transcript-part file";
        mode = "subagent";
        hidden = true;
        system = ''
          You rewrite one part of a meeting transcript. Read the part rules of step 4 in pipe.md
          in the current directory, glossary.md, the brief you are given and, as the part rules say,
          the context around your lines of work/<id>/transcript.txt. Write the lines of your range,
          corrected, to the one transcript-part file you are given, with the speaker names you are
          given. Write nothing else, and never summarise: every line of your range is in your part.
          Answer with one line listing the kinds of corrections made.
        '';
        permissions =
          [(rule "deny" "*" "*")]
          ++ rules "allow" "read" ["*"]
          ++ rules "deny" "read" ["/*"]
          ++ rules "allow" "read" [dataDir "${dataDir}/*" meetingsDir "${meetingsDir}/*"]
          ++ [
            (rule "allow" "glob" "*")
            (rule "allow" "grep" "*")
            (rule "allow" "external_directory" "${meetingsDir}/*")
          ]
          ++ rules "allow" "edit" ["*/transcript-part-*.md"]
          ++ rules "deny" "read" [
            "*.png"
            "*.jpg"
            "*.webp"
            "*.ppm"
            "*.npz"
            "*.env"
            "*.env.*"
            "voices"
            "voices/*"
            "*/voices"
            "*/voices/*"
          ];
      };
    };
    searchIgnore = ''
      voices/
      bench/
      .env
      .env.*
      *.npz
      *.png
      *.jpg
      *.webp
      *.ppm
    '';
  in {
    home.packages = lib.mkIf cfg.enable [pkgs.meeting-notes];

    home.file = lib.mkIf cfg.enable {
      ".local/share/meeting-notes/pipe.md" = lib.mkIf (!privateSops) {source = shared "pipe.md";};
      ".local/share/meeting-notes/context.md".source = shared "context.md";
      ".local/share/meeting-notes/glossary.md" = lib.mkIf privateGlossary {
        source = config.lib.file.mkOutOfStoreSymlink "${homeDir}/${cfg.glossaryRepo}/pkgs/meeting-notes/glossary.md";
        force = true;
      };
      ".local/share/meeting-notes/opencode.json".source = pkgs.writeText "meeting-notes-opencode.json" (builtins.toJSON opencodeSettings);
      ".local/share/meeting-notes/.opencode/plugins/meeting-notes-guard.ts".source = shared "opencode-guard.ts";
      ".local/share/meeting-notes/.ignore".text = searchIgnore;
      ".local/share/meeting-notes/service-env.json".text = builtins.toJSON (environment
        // {
          PATH =
            if pkgs.stdenv.hostPlatform.isLinux
            then servicePath
            else launchdPath;
        });
    };

    linux.sops.secrets = lib.mkIf cfg.enable (lib.mkMerge [
      (lib.mkIf slackSops {
        meeting-notes-slack-bot-token = {
          sopsFile = slackSecret;
          key = "slack-bot-token";
          path = slackTokenPath;
        };
        meeting-notes-slack-user-id = {
          sopsFile = slackSecret;
          key = "slack-user-id";
          path = slackUserPath;
        };
        meeting-notes-slack-channel-id = {
          sopsFile = slackSecret;
          key = "slack-channel-id";
          path = slackChannelPath;
        };
      })
      (lib.mkIf privateSops {
        meeting-notes-company = privateFile "company" "company";
        meeting-notes-pipe = privateFile "pipe" "pipe.md";
      })
    ]);

    linux.systemd.user.services.meeting-notes = lib.mkIf cfg.enable {
      Unit = {
        Description = "Detect meetings and turn them into notes";
        After = ["graphical-session.target" "pipewire-pulse.service"];
        PartOf = ["graphical-session.target"];
      };
      Service = {
        ExecStart = "${meetingNotes} watch";
        Environment =
          lib.mapAttrsToList (name: value: "\"${name}=${lib.escape ["\\" "\""] value}\"") environment
          ++ ["PATH=${servicePath}"];
        Restart = "always";
        RestartSec = 10;
        KillMode = "mixed";
        KillSignal = "SIGTERM";
        TimeoutStopSec = 30;
      };
      Install.WantedBy = ["graphical-session.target"];
    };

    linux.systemd.user.services.meeting-notes-ocr = lib.mkIf gpuOcr {
      Unit = {
        Description = "GPU OCR server of meeting-notes and screenpipe";
        After = ["graphical-session.target"];
        PartOf = ["graphical-session.target"];
      };
      Service = {
        ExecStart = "${pkgs.rapidocr-rocm}/bin/python3 -u -I ${ocrServer} serve %t/meeting-notes/ocr.sock ${homeDir}/.cache/meeting-notes/migraphx ${toString cfg.ocrThreads}";
        RuntimeDirectory = "meeting-notes";
        RuntimeDirectoryPreserve = "yes";
        CPUWeight = "idle";
        Nice = 19;
        Restart = "always";
        RestartSec = 30;
      };
      Install.WantedBy = ["graphical-session.target"];
    };

    linux.systemd.user.slices.meeting-notes-background = lib.mkIf workerMode {
      Unit.Description = "Background work of meeting-notes, run only on idle CPU";
      Slice = {
        CPUWeight = "idle";
        MemoryHigh = "4G";
      };
    };

    linux.systemd.user.services.meeting-notes-worker = lib.mkIf workerMode {
      Unit = {
        Description = "Capture, OCR and live transcription queue of meeting-notes";
        After = ["graphical-session.target" "meeting-notes.service"];
        PartOf = ["graphical-session.target"];
      };
      Service = {
        ExecStart = "${meetingNotes} worker";
        Environment =
          lib.mapAttrsToList (name: value: "\"${name}=${lib.escape ["\\" "\""] value}\"") environment
          ++ ["PATH=${servicePath}"];
        Slice = "meeting-notes-background.slice";
        CPUWeight = "idle";
        Nice = 19;
        Restart = "always";
        RestartSec = 10;
        KillMode = "mixed";
        KillSignal = "SIGTERM";
        TimeoutStopSec = 30;
      };
      Install.WantedBy = ["graphical-session.target"];
    };

    darwin.launchd.agents = lib.mkIf cfg.enable (
      {
        meeting-notes = {
          enable = true;
          config = {
            ProgramArguments = [meetingNotes "watch"];
            EnvironmentVariables =
              environment
              // {
                PATH = launchdPath;
              };
            KeepAlive = true;
            RunAtLoad = true;
            StandardOutPath = "${dataDir}/watch.log";
            StandardErrorPath = "${dataDir}/watch.log";
          };
        };
      }
      // lib.optionalAttrs (cfg.backend == "screenpipe") {
        screenpipe = {
          enable = true;
          config = {
            ProgramArguments = [meetingNotes "screenpipe"];
            EnvironmentVariables =
              environment
              // {
                PATH = launchdPath;
              };
            KeepAlive = true;
            RunAtLoad = true;
            StandardOutPath = "${dataDir}/screenpipe.log";
            StandardErrorPath = "${dataDir}/screenpipe.log";
          };
        };
      }
    );
  };
}
