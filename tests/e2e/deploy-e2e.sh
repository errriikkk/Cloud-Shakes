#!/usr/bin/env bash
# End-to-end test of SHAKES Deploy on core-01 (real builds, real containers, real HTTPS).
set -u
API=https://api.shakes.es; R="--resolve api.shakes.es:443:127.0.0.1"
PASS=0; FAILN=0
ok()  { echo "  OK   $1"; PASS=$((PASS+1)); }
bad() { echo "  FAIL $1"; FAILN=$((FAILN+1)); }
check(){ if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1: got '$2' expected '$3'"; fi; }
has(){ if echo "$2" | grep -q "$3"; then ok "$1"; else bad "$1: '$3' not found in: $(echo "$2" | head -c 200)"; fi; }
j()  { python3 -c "import sys,json;d=json.load(sys.stdin);print(eval('d'+sys.argv[1]))" "$1"; }
TOKEN=$(docker exec -w /app cloud_backend node -e "
const a=require('./dist/utils/auth');const {PrismaClient}=require('@prisma/client');const p=new PrismaClient();
p.user.findFirst({where:{username:'admin'}}).then(u=>{console.log(a.generateAccessToken({id:u.id}));process.exit(0)})" 2>/dev/null | tail -1)
C() { curl -s $R -H "Authorization: Bearer $TOKEN" -H "X-CSRF-Token: e2e" -b "csrf-token=e2e" -H "Origin: https://cloud.shakes.es" "$@"; }
wait_dep() { for i in $(seq 1 200); do st=$(C $API/api/deploy/deployments/$1 | j "['status']" 2>/dev/null); case "$st" in ready|failed) echo "$st"; return;; esac; sleep 3; done; echo timeout; }
# Fetch through the local Caddy with the real certificate (retries while the certificate is issued)
site() { for i in $(seq 1 30); do out=$(curl -s --max-time 15 --resolve "$1:443:127.0.0.1" "https://$1${2:-/}"); [ -n "$out" ] && { echo "$out"; return; }; sleep 3; done; }
mkproj() { C -X POST $API/api/deploy/projects -H 'Content-Type: application/json' -d "$1" | j "['id']"; }
zipdeploy() { C -X POST "$API/api/deploy/projects/$1/deployments/zip?environment=production" -F "file=@$2;type=application/zip" | j "['id']"; }
# ZIP archives are built from tests/e2e/fixtures (kept in the repo, so the suite is self-contained)
FIX="$(cd "$(dirname "$0")" && pwd)/fixtures"
D=$(mktemp -d /tmp/deploy-e2e.XXXXXX)
mkzip() { python3 -c "import sys,os,zipfile
src,dst=sys.argv[1:3]
with zipfile.ZipFile(dst,'w',zipfile.ZIP_DEFLATED) as z:
    for r,_,fs in os.walk(src):
        for f in fs: z.write(os.path.join(r,f), os.path.relpath(os.path.join(r,f), src))" "$1" "$2"; }
for f in v1 v2 broken pyapp; do mkzip "$FIX/$f" "$D/$f.zip"; done
mkzip "$FIX/vite-app" "$D/vite.zip"

echo "== deployer"
check "deployer reachable" "$(C $API/api/deploy/status | j "['deployer']")" "ok"

echo "== 1. Static site from ZIP: publish, update, failed build keeps old version, rollback"
P1=$(mkproj '{"name":"e2e static","slug":"e2e-static","runtime":"static","outputDir":"."}')
HOST1=e2e-static.shakes.es
DV1=$(zipdeploy $P1 $D/v1.zip); check "v1 deployed" "$(wait_dep $DV1)" "ready"
has "v1 served over HTTPS" "$(site $HOST1)" "SHAKES deploy v1"
DV2=$(zipdeploy $P1 $D/v2.zip); check "v2 deployed" "$(wait_dep $DV2)" "ready"
has "v2 served" "$(site $HOST1)" "SHAKES deploy v2"
C -o /dev/null -X PATCH $API/api/deploy/projects/$P1 -H 'Content-Type: application/json' -d '{"buildCommand":"npm run build"}'
DB=$(zipdeploy $P1 $D/broken.zip); check "broken build fails" "$(wait_dep $DB)" "failed"
has "failure is logged" "$(C $API/api/deploy/deployments/$DB | j "['buildLog']")" "exit code 3"
has "v2 still serving after failure" "$(site $HOST1)" "SHAKES deploy v2"
C -o /dev/null -X PATCH $API/api/deploy/projects/$P1 -H 'Content-Type: application/json' -d '{"buildCommand":""}'
RB=$(C -X POST $API/api/deploy/deployments/$DV1/rollback | j "['id']"); check "rollback to v1" "$(wait_dep $RB)" "ready"
has "v1 served again (no rebuild)" "$(site $HOST1)" "SHAKES deploy v1"
check "only one container for the env" "$(docker ps --filter label=shakes.project=$P1 --filter label=shakes.env=production -q | wc -l)" "1"

echo "== 1b. Site plugins: injection proxy, loader, analytics, announcement, uptime"
PJ='Content-Type: application/json'
C -o /dev/null -X PUT $API/api/deploy/projects/$P1/plugins/analytics -H "$PJ" -d '{"enabled":true}'
check "announcement needs text" "$(C -o /dev/null -w '%{http_code}' -X PUT $API/api/deploy/projects/$P1/plugins/announcement -H "$PJ" -d '{"enabled":true,"config":{"text":""}}')" "400"
C -o /dev/null -X PUT $API/api/deploy/projects/$P1/plugins/announcement -H "$PJ" -d '{"enabled":true,"config":{"text":"E2E announcement","tone":"dark"}}'
C -o /dev/null -X PUT $API/api/deploy/projects/$P1/plugins/uptime -H "$PJ" -d '{"enabled":true,"config":{"intervalMin":1}}'
check "redeploy needed to add the proxy" "$(C $API/api/deploy/projects/$P1/plugins | j "['needsRedeploy']")" "True"
ACT=$(C $API/api/deploy/projects/$P1 | python3 -c "import sys,json;print([d['id'] for d in json.load(sys.stdin)['deployments'] if d['active'] and d['environment']=='production'][0])")
RP=$(C -X POST $API/api/deploy/deployments/$ACT/rollback | j "['id']"); check "re-activated with plugins" "$(wait_dep $RP)" "ready"
check "no redeploy pending" "$(C $API/api/deploy/projects/$P1/plugins | j "['needsRedeploy']")" "False"
has "loader injected into HTML" "$(site $HOST1)" "/api/deploy/p/$P1.js"
has "page content intact" "$(site $HOST1)" "SHAKES deploy v1"
EDGE=$(docker ps --filter label=shakes.project=$P1 --filter label=shakes.role=edge -q | head -1)
APPC=$(docker ps --filter label=shakes.project=$P1 --filter label=shakes.role=app -q | head -1)
check "edge proxy running" "$(docker inspect -f '{{.State.Running}}' $EDGE)" "true"
check "app shares the edge network" "$(docker inspect -f '{{.HostConfig.NetworkMode}}' $APPC)" "container:$(docker inspect -f '{{.Id}}' $EDGE)"
check "edge runs unprivileged" "$(docker exec $EDGE id -u)" "1000"
LJS=$(curl -s $R $API/api/deploy/p/$P1.js)
has "loader carries the announcement" "$LJS" "E2E announcement"
has "loader carries analytics" "$LJS" "/collect/"
UA='Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'
check "page view accepted" "$(curl -s $R -o /dev/null -w '%{http_code}' -X POST $API/api/deploy/collect/$P1 -H "Origin: https://$HOST1" -H "User-Agent: $UA" -H 'Content-Type: text/plain' -d '{"p":"/e2e?secret=1","r":"news.example.com","w":1280}')" "204"
curl -s $R -o /dev/null -X POST $API/api/deploy/collect/$P1 -H "Origin: https://evil.example.com" -H "User-Agent: $UA" -d '{"p":"/forged"}'
curl -s $R -o /dev/null -X POST $API/api/deploy/collect/$P1 -H "Origin: https://$HOST1" -H "User-Agent: Googlebot/2.1" -d '{"p":"/bot"}'
AN=$(C "$API/api/deploy/projects/$P1/analytics?days=1")
check "one view counted (forged origin and bots ignored)" "$(echo "$AN" | j "['totals']['views']")" "1"
check "query string stripped" "$(echo "$AN" | j "['pages'][0]['key']")" "/e2e"
check "referrer host recorded" "$(echo "$AN" | j "['referrers'][0]['key']")" "news.example.com"
UP=""; for i in $(seq 1 40); do UP=$(C "$API/api/deploy/projects/$P1/uptime?hours=1" | j "['count']" 2>/dev/null); [ "${UP:-0}" -ge 1 ] 2>/dev/null && break; sleep 3; done
check "uptime probe recorded" "$( [ "${UP:-0}" -ge 1 ] && echo yes || echo no)" "yes"
check "uptime probe is up" "$(C "$API/api/deploy/projects/$P1/uptime?hours=1" | j "['last']['ok']")" "True"

echo "== 2. Vite SPA from ZIP (npm install + build in sandbox)"
P2=$(mkproj '{"name":"e2e vite","slug":"e2e-vite","runtime":"spa","installCommand":"npm install","buildCommand":"npm run build","outputDir":"dist"}')
DVT=$(zipdeploy $P2 $D/vite.zip); check "vite build deployed" "$(wait_dep $DVT)" "ready"
IDX=$(site e2e-vite.shakes.es)
JS=$(echo "$IDX" | grep -o '/assets/[^"]*\.js' | head -1)
has "built bundle contains app code" "$(site e2e-vite.shakes.es $JS)" "SHAKES vite build"
has "SPA fallback for client routes" "$(site e2e-vite.shakes.es /some/client/route)" "<div id=\"app\">"

echo "== 3. Node app from public Git (clone + install + start + health check)"
P3=$(mkproj '{"name":"e2e node","slug":"e2e-node","repoUrl":"https://github.com/heroku/node-js-getting-started","branch":"main","runtime":"node","installCommand":"npm install --omit=dev","startCommand":"npm start","appPort":3000,"memoryMb":384}')
DN=$(C -X POST $API/api/deploy/projects/$P3/deployments -H 'Content-Type: application/json' -d '{"environment":"production"}' | j "['id']")
check "node app deployed" "$(wait_dep $DN)" "ready"
has "commit recorded" "$(C $API/api/deploy/deployments/$DN | j "['commitSha']")" "[0-9a-f]\{40\}"
has "node app served" "$(site e2e-node.shakes.es)" "Getting Started"
has "runtime logs" "$(C "$API/api/deploy/deployments/$DN/runtime-logs?tail=50" | j "['logs']")" "."
has "runtime stats" "$(C $API/api/deploy/projects/$P3/runtime | j "['containers'][0]['state']")" "running"

echo "== 4. Isolation (probes from inside the deployed app container)"
CID=$(docker ps --filter label=shakes.deployment=$DN -q | head -1)
BACKEND_IP=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' cloud_backend | awk '{print $1}')
probe() { docker exec "$CID" node -e "const s=require('net').connect({host:'$1',port:$2,timeout:4000});s.on('connect',()=>{console.log('OPEN');process.exit(0)});s.on('error',()=>{console.log('BLOCKED');process.exit(0)});s.on('timeout',()=>{console.log('BLOCKED');process.exit(0)})"; }
check "host smr panel (gateway:4300)" "$(probe 172.30.1.1 4300)" "BLOCKED"
check "host LAN address (192.168.1.20:4300)" "$(probe 192.168.1.20 4300)" "BLOCKED"
check "host SSH (172.30.1.1:2222)" "$(probe 172.30.1.1 2222)" "BLOCKED"
check "SHAKES backend container" "$(probe $BACKEND_IP 5000)" "BLOCKED"
check "other docker networks (172.17.0.1:80)" "$(probe 172.17.0.1 80)" "BLOCKED"
check "internet reachable" "$(probe 1.1.1.1 443)" "OPEN"
check "runs as non-root" "$(docker exec $CID id -u)" "1000"
check "root filesystem read-only" "$(docker exec $CID sh -c 'touch /etc/x 2>/dev/null && echo writable || echo readonly')" "readonly"
check "memory limit applied" "$(docker inspect -f '{{.HostConfig.Memory}}' $CID)" "$((384*1024*1024))"
check "no docker socket inside" "$(docker exec $CID sh -c 'test -S /var/run/docker.sock && echo yes || echo no')" "no"

echo "== 5. Signed push webhook"
SECRET=$(C $API/api/deploy/projects/$P3 | j "['webhookSecret']")
BODY='{"ref":"refs/heads/main","after":"0000000000000000000000000000000000000000","head_commit":{"message":"e2e webhook"}}'
SIG=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$SECRET" | awk '{print $2}')
check "bad signature rejected" "$(curl -s $R -o /dev/null -w '%{http_code}' -X POST $API/api/deploy/hooks/github/$P3 -H 'X-GitHub-Event: push' -H 'Content-Type: application/json' -H 'X-Hub-Signature-256: sha256=deadbeef' -d "$BODY")" "401"
WH=$(curl -s $R -X POST $API/api/deploy/hooks/github/$P3 -H 'X-GitHub-Event: push' -H 'Content-Type: application/json' -H "X-Hub-Signature-256: sha256=$SIG" -d "$BODY" | j "['deploymentId']")
check "push triggers a deployment" "$(wait_dep $WH)" "ready"

echo "== 6. Python backend: PostgreSQL + Redis + release command + /data volume"
P4=$(mkproj '{"name":"e2e python","slug":"e2e-python","runtime":"python","runtimeVersion":"3.13","installCommand":"python -m venv .venv && pip install --no-cache-dir -r requirements.txt","startCommand":"python app.py","releaseCommand":"python release.py","appPort":8000,"healthCheckPath":"/health","persistentStorage":true,"memoryMb":384,"services":["postgres","redis"]}')
DP1=$(zipdeploy $P4 $D/pyapp.zip); check "python backend deployed" "$(wait_dep $DP1)" "ready"
LOG=$(C $API/api/deploy/deployments/$DP1 | j "['buildLog']")
has "postgres provisioned" "$LOG" "postgres ready"
has "redis provisioned" "$LOG" "redis ready"
has "release command ran" "$LOG" "Release command finished"
has "health check on custom path" "$LOG" "GET /health"
H1=$(site e2e-python.shakes.es /hit)
check "postgres write" "$(echo "$H1" | j "['db']")" "1"
check "redis write" "$(echo "$H1" | j "['redis']")" "1"
check "/data write" "$(echo "$H1" | j "['file']")" "1"
has "python version selected" "$(echo "$H1" | j "['python']")" "^3\.13"
DP2=$(zipdeploy $P4 $D/pyapp.zip); check "second version deployed" "$(wait_dep $DP2)" "ready"
H2=$(site e2e-python.shakes.es /hit)
check "database persists across versions" "$(echo "$H2" | j "['db']")" "2"
check "redis persists across versions" "$(echo "$H2" | j "['redis']")" "2"
check "/data persists across versions" "$(echo "$H2" | j "['file']")" "2"
SVC=$(C $API/api/deploy/projects/$P4/services)
PGID=$(echo "$SVC" | python3 -c "import sys,json;print([s['id'] for s in json.load(sys.stdin)['services'] if s['kind']=='postgres'][0])")
check "postgres reported running" "$(echo "$SVC" | python3 -c "import sys,json;print([s['runtime']['state'] for s in json.load(sys.stdin)['services'] if s['kind']=='postgres'][0])")" "running"
PW=$(C $API/api/deploy/projects/$P4/services/$PGID/credentials | j "['password']")
check "db password masked in build log" "$(C $API/api/deploy/deployments/$DP2 | j "['buildLog']" | grep -c "$PW")" "0"
check "pg_dump backup downloads" "$(C $API/api/deploy/projects/$P4/services/$PGID/dump | head -c 5)" "PGDMP"
check "service delete needs confirmation" "$(C -o /dev/null -w '%{http_code}' -X DELETE $API/api/deploy/projects/$P4/services/$PGID -H 'Content-Type: application/json' -d '{}')" "400"
PGC=$(docker ps --filter label=shakes.project=$P4 --filter label=shakes.service=postgres -q | head -1)
PGIP=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' $PGC)
GW=$(echo "$PGIP" | sed 's/\.[0-9]*$/.1/')
check "postgres has no published ports" "$(docker port $PGC | wc -l)" "0"
check "postgres runs unprivileged" "$(docker exec $PGC id -u)" "70"
check "postgres has no internet" "$(docker exec $PGC sh -c 'nc -z -w 3 1.1.1.1 443 >/dev/null 2>&1 && echo OPEN || echo BLOCKED')" "BLOCKED"
check "postgres cannot reach the host" "$(docker exec $PGC sh -c "nc -z -w 3 $GW 2222 >/dev/null 2>&1 && echo OPEN || echo BLOCKED")" "BLOCKED"
CID=$(docker ps --filter label=shakes.project=$P3 --filter label=shakes.role=app -q | head -1)
check "other projects cannot reach the database" "$(probe $PGIP 5432)" "BLOCKED"

echo "== 7. Cleanup"
for P in $P1 $P2 $P3 $P4; do C -o /dev/null -X DELETE $API/api/deploy/projects/$P; done
sleep 3
# Only this run's projects: real user projects may be deployed on the same host
check "no e2e containers left" "$(docker ps -a --filter label=shakes.role=app --format '{{.Names}}' | grep -c '^shakes-e2e-')" "0"
check "no e2e edge proxies left" "$(docker ps -a --filter label=shakes.role=edge --format "{{.Names}}" | grep -c "^shakes-e2e-")" "0"
check "no e2e volumes left" "$(docker volume ls --filter label=shakes.project=$P4 -q | wc -l)" "0"
check "no e2e networks left" "$(docker network ls --filter label=shakes.project=$P4 -q | wc -l)" "0"
check "no e2e Caddy sites left" "$(for P in $P1 $P2 $P3 $P4; do ls /etc/caddy/shakes.d/$P-*.caddy 2>/dev/null; done | wc -l)" "0"
check "hs still OK" "$(curl -s -o /dev/null -w '%{http_code}' --resolve hs.shakes.es:443:127.0.0.1 https://hs.shakes.es/key)" "400"
check "smr still OK" "$(curl -s -o /dev/null -w '%{http_code}' --resolve smr.shakes.es:443:127.0.0.1 https://smr.shakes.es/)" "200"
rm -rf "$D"
echo "== RESULT: $PASS passed, $FAILN failed"
