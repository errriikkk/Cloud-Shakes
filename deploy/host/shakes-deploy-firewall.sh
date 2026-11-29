#!/bin/sh
# SHAKES Deploy network isolation (idempotent). Applied at boot after Docker.
#  - build/run networks may reach the internet only
#  - they may not open connections to the host (smr, uvicorn, ssh…) nor to private networks/other containers
#  - the deployer (172.30.1.2) may open connections into app containers for health checks
#  - per-project service networks (172.31.0.0/16, Docker "internal": no route out) may not reach the host either
set -e
NETS="172.30.0.0/24 172.30.1.0/24"
PRIVATE="10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 169.254.0.0/16"
iptables -N DOCKER-USER 2>/dev/null || true
for N in $NETS; do
  iptables -C INPUT -s "$N" -m conntrack ! --ctstate ESTABLISHED,RELATED -j DROP 2>/dev/null \
    || iptables -I INPUT -s "$N" -m conntrack ! --ctstate ESTABLISHED,RELATED -j DROP
  for D in $PRIVATE; do
    iptables -C DOCKER-USER -s "$N" -d "$D" -m conntrack ! --ctstate ESTABLISHED,RELATED -j DROP 2>/dev/null \
      || iptables -I DOCKER-USER -s "$N" -d "$D" -m conntrack ! --ctstate ESTABLISHED,RELATED -j DROP
  done
done
# Project service networks: only the host is reachable from an internal bridge (its gateway IP)
iptables -C INPUT -s 172.31.0.0/16 -m conntrack ! --ctstate ESTABLISHED,RELATED -j DROP 2>/dev/null   || iptables -I INPUT -s 172.31.0.0/16 -m conntrack ! --ctstate ESTABLISHED,RELATED -j DROP
# Deployer health checks (inserted last so it sits on top)
iptables -C DOCKER-USER -s 172.30.1.2/32 -d 172.30.1.0/24 -j ACCEPT 2>/dev/null \
  || iptables -I DOCKER-USER -s 172.30.1.2/32 -d 172.30.1.0/24 -j ACCEPT
echo "shakes deploy firewall applied"
