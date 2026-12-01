{...}: {
  nixos = {
    services.openssh = {
      enable = true;

      settings = {
        PasswordAuthentication = false;
        KbdInteractiveAuthentication = false;
        PermitRootLogin = "no";
        X11Forwarding = false;

        UseDns = false;

        AllowUsers = ["potb"];

        ClientAliveInterval = 60;
        ClientAliveCountMax = 10;
      };
    };
  };

  darwin = {
    services.openssh = {
      enable = true;
      extraConfig = ''
        PasswordAuthentication no
        KbdInteractiveAuthentication no
        PermitRootLogin no
        X11Forwarding no
        AllowUsers potb
      '';
    };
  };

  home = {
    programs.ssh = {
      enable = true;

      enableDefaultConfig = false;

      settings."*" = {
        Compression = false;
        ForwardAgent = false;
        HashKnownHosts = false;
        ServerAliveInterval = 0;
        ServerAliveCountMax = 3;
        UserKnownHostsFile = "~/.ssh/known_hosts";
        ControlMaster = "no";
        ControlPath = "~/.ssh/master-%r@%n:%p";
        ControlPersist = "no";
      };

      settings."github.com" = {
        HostName = "github.com";
        User = "git";
      };
    };

    linux = {
      programs.ssh.settings."*".AddKeysToAgent = "no";

      programs.ssh.settings."github.com" = {
        IdentityFile = "~/.ssh/id_ed25519";
        IdentitiesOnly = true;
      };
    };

    darwin = {
      programs.ssh.settings."*" = {
        IdentityFile = "~/.ssh/id_ed25519";
        IdentitiesOnly = true;
        AddKeysToAgent = "yes";
        UseKeychain = "yes";
        IgnoreUnknown = "UseKeychain";
      };
    };
  };
}
