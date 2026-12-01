{...}: {
  home = {config, ...}: let
    data = "${config.home.homeDirectory}/.config/herdr-app/data";
  in {
    sops.secrets = {
      linear-key = {
        sopsFile = ../../secrets/herdr.yaml;
        path = "${data}/linear/key";
      };
      herdr-ship-repo = {
        sopsFile = ../../secrets/private.yaml;
        key = "ship-repo";
        path = "${data}/ship-repo.json";
      };
      ai-spend-openrouter-key = {
        sopsFile = ../../secrets/herdr.yaml;
        key = "openrouter-key";
        path = "${data}/ai-spend/openrouter.key";
        mode = "0600";
      };
      ai-spend-vercel-key = {
        sopsFile = ../../secrets/herdr.yaml;
        key = "vercel-ai-key";
        path = "${data}/ai-spend/vercel.key";
        mode = "0600";
      };
    };
  };
}
