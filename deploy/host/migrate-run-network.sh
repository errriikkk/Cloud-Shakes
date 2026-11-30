#!/bin/sh
# Recreates the shakes-run network with a reserved address range (apps: 172.30.1.128/25), so the
# deployer's fixed 172.30.1.2 can never be taken by an app container after a reboot.
# Reconnects the deployed containers that were attached. Idempotent; run as a docker-capable user.
set -eu
NET=shakes-run
if docker network inspect -f '{{range .IPAM.Config}}{{.IPRange}}{{end}}' $NET 2>/dev/null | grep -q '172.30.1.128/25'; then
  echo "$NET already has the reserved range"; exit 0
fi
ATTACHED=$(docker network inspect -f '{{range .Containers}}{{.Name}} {{end}}' $NET 2>/dev/null || true)
echo "attached: ${ATTACHED:-none}"
for c in $ATTACHED; do docker network disconnect -f $NET "$c"; done
docker network disconnect -f $NET cloud_deployer 2>/dev/null || true
docker network rm $NET
docker network create --driver bridge --subnet 172.30.1.0/24 --gateway 172.30.1.1 --ip-range 172.30.1.128/25 \
  --label shakes.managed=true -o com.docker.network.bridge.enable_icc=true $NET
for c in $ATTACHED; do
  [ "$c" = "cloud_deployer" ] && continue
  docker network connect $NET "$c"
  docker restart "$c" >/dev/null
  # Apps that share this container's network namespace must rejoin it
  for app in $(docker ps -aq --filter "label=shakes.edge=$(docker inspect -f '{{.Id}}' "$c")"); do docker restart "$app" >/dev/null; done
done
echo "done"
