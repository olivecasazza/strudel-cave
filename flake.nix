{
  description = "Procedural 2D caves and ray-traced reverb profiles for Strudel";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";

  outputs = { self, nixpkgs }:
    let
      systems = [ "aarch64-darwin" "x86_64-darwin" "aarch64-linux" "x86_64-linux" ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in
    {
      packages = forAllSystems (pkgs: rec {
        strudel-cave = pkgs.callPackage ./nix/package.nix { };
        default = strudel-cave;
        demo = pkgs.callPackage ./nix/demo.nix { src = self; };
      });

      apps = forAllSystems (pkgs: {
        default = {
          type = "app";
          program = "${self.packages.${pkgs.stdenv.hostPlatform.system}.strudel-cave}/bin/strudel-cave";
        };
        demo = {
          type = "app";
          program = "${self.packages.${pkgs.stdenv.hostPlatform.system}.demo}/bin/strudel-cave-demo";
        };
      });

      checks = forAllSystems (pkgs:
        let
          package = self.packages.${pkgs.stdenv.hostPlatform.system}.strudel-cave;
        in
        {
          strudel-cave = package;

          serve = pkgs.runCommand "strudel-cave-serve-check"
            {
              nativeBuildInputs = [ pkgs.curl pkgs.nodejs_22 ];
              __darwinAllowLocalNetworking = true;
            }
            ''
              port=$(node -e "const s=require('net').createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})")
              PORT=$port ${package}/bin/strudel-cave &
              server=$!
              trap 'kill $server' EXIT
              base=http://127.0.0.1:$port

              for _ in $(seq 50); do
                curl -s -o /dev/null $base/src/strudel.mjs && break
                sleep 0.2
              done

              curl -s -D headers -o /dev/null $base/src/strudel.mjs
              head -n1 headers | grep -q ' 200'
              grep -qi '^content-type: text/javascript' headers
              grep -qi '^access-control-allow-origin: \*' headers

              status=$(curl -s --path-as-is -o /dev/null -w '%{http_code}' $base/../../etc/passwd)
              test "$status" = 404

              touch $out
            '';
        });

      devShells = forAllSystems (pkgs: {
        default = pkgs.mkShell { packages = [ pkgs.nodejs_22 ]; };
      });

      overlays.default = final: _prev: {
        strudel-cave = final.callPackage ./nix/package.nix { };
      };

      processComposeModules.default = ./nix/layer.nix;
    };
}
