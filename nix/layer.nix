# process-compose-flake module: serves the package to a local Strudel REPL.
# Builds from the consumer's pkgs, so a stack shares one nixpkgs closure.
{
  pkgs,
  lib,
  config,
  ...
}:

let
  cfg = config.strudel-cave;
  package = pkgs.callPackage ./package.nix { };
in
{
  options.strudel-cave.port = lib.mkOption {
    type = lib.types.port;
    default = 4173;
    description = "Port the package is served on.";
  };

  config.settings.processes.strudel-cave = {
    description = "cave plugin on http://localhost:${toString cfg.port}/src/strudel.mjs";
    command = package;
    environment.PORT = toString cfg.port;
    readiness_probe.http_get = {
      host = "127.0.0.1";
      inherit (cfg) port;
      path = "/src/strudel.mjs";
    };
  };
}
