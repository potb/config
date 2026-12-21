{
  config,
  lib,
  pkgs,
  ...
}: let
  knowledge = config.home-manager.users.potb.services.costo-knowledge;
  tokenFile = "${config.home-manager.users.potb.home.homeDirectory}/.config/costo-knowledge/agents-token";
  contextCommand = "knowledge-prod-query";
  knowledgeQuery = pkgs.writeShellScriptBin contextCommand ''
    export KNOWLEDGE_MCP_URL=${lib.escapeShellArg knowledge.mcpUrl}
    export KNOWLEDGE_TOKEN_FILE="''${KNOWLEDGE_TOKEN_FILE:-${tokenFile}}"
    exec ${lib.getExe pkgs.python3} -I ${./knowledge/query.py} "$@"
  '';
in {
  home-manager.users.potb = {
    home.packages = [knowledgeQuery];
    sops.secrets.knowledge-agents-token = {
      sopsFile = ../../../secrets/knowledge.yaml;
      key = "agents-token";
      path = tokenFile;
    };
  };

  services.meeting-notes = {
    backend = "native";
    inherit contextCommand;
    model = "large-v3";
    live = true;
    liveMode = "worker";
    ocrEngine = "rapidocr-gpu";
    ocrGate = "on";
    captureSeconds = 1;
    retentionDays = null;
    privateData = true;
    slack = {
      enable = true;
      postTo = "channel";
    };
  };
}
