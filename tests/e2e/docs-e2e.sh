#!/usr/bin/env bash
# Documents API end-to-end checks against the live API through Caddy (run on the host).
set -u
API=https://api.shakes.es
R="--resolve api.shakes.es:443:127.0.0.1"
PASS=0; FAILN=0
ok()   { echo "  OK   $1"; PASS=$((PASS+1)); }
bad()  { echo "  FAIL $1"; FAILN=$((FAILN+1)); }
check(){ if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1: got '$2' expected '$3'"; fi; }
j()    { python3 -c "import sys,json;d=json.load(sys.stdin);print(eval('d'+sys.argv[1]))" "$1"; }

TOKEN=$(docker exec -w /app cloud_backend node -e "
const a=require('./dist/utils/auth');const {PrismaClient}=require('@prisma/client');const p=new PrismaClient();
p.user.findFirst({where:{username:'admin'}}).then(u=>{console.log(a.generateAccessToken({id:u.id}));process.exit(0)})" 2>/dev/null | tail -1)
AUTH=(-H "Authorization: Bearer $TOKEN" -H "X-CSRF-Token: e2e" -b "csrf-token=e2e" -H "Origin: https://cloud.shakes.es")
C() { curl -s $R "${AUTH[@]}" -H 'Content-Type: application/json' "$@"; }
P='{"type":"paragraph","content":[{"type":"text","text":"%s"}]}'
body() { printf '{"type":"doc","content":[%s]}' "$(printf "$P" "$1")"; }

echo "== 1. Create from template (client metadata ignored)"
D=$(C -X POST $API/api/documents -d "{\"title\":\"e2e doc\",\"icon\":\"rocket:violet\",\"tags\":[\"e2e-tag\"],\"content\":{\"type\":\"doc\",\"content\":[$(printf "$P" 'hello world')],\"__acl\":[{\"userId\":\"x\",\"permission\":\"full\"}]}}")
DID=$(echo "$D" | j "['id']")
check "icon stored" "$(echo "$D" | j "['icon']")" "rocket:violet"
check "tags stored" "$(echo "$D" | j "['tags'][0]")" "e2e-tag"
check "injected __acl dropped" "$(echo "$D" | j "['content'].get('__acl')")" "None"

echo "== 2. Metadata + content autosave"
U=$(C -X PUT $API/api/documents/$DID -d "{\"title\":\"e2e doc 2\",\"tags\":[\"e2e-tag\",\"second\"],\"starred\":true,\"coverUrl\":\"gradient:2\",\"content\":$(body 'first save')}")
check "starred" "$(echo "$U" | j "['starred']")" "True"
check "cover" "$(echo "$U" | j "['coverUrl']")" "gradient:2"
U=$(C -X PUT $API/api/documents/$DID -d "{\"content\":{\"type\":\"doc\",\"content\":[],\"__acl\":[{\"userId\":\"x\",\"permission\":\"full\"}]}}")
check "__acl injection via PUT ignored" "$(echo "$U" | j "['content'].get('__acl')")" "None"

echo "== 3. Save version captures the current state"
C -o /dev/null -X PUT $API/api/documents/$DID -d "{\"content\":$(body 'version me'),\"saveVersion\":true}"
V=$(C $API/api/documents/$DID/versions)
check "latest version = current text" "$(echo "$V" | j "['versions'][0]['content']['content'][0]['content'][0]['text']")" "version me"
VID=$(echo "$V" | j "['versions'][0]['id']")
NV=$(echo "$V" | j "['versions'].__len__()")

echo "== 4. Restore keeps the current state as a version"
C -o /dev/null -X PUT $API/api/documents/$DID -d "{\"content\":$(body 'after')}"
R1=$(C -X POST $API/api/documents/$DID/restore/$VID)
check "restored text" "$(echo "$R1" | j "['content']['content'][0]['content'][0]['text']")" "version me"
check "one more version" "$(C $API/api/documents/$DID/versions | j "['versions'].__len__()")" "$((NV+1))"

echo "== 5. Comments and suggestions"
CM=$(C -X POST $API/api/documents/$DID/comments -d '{"text":"e2e comment"}')
CID=$(echo "$CM" | j "['comments'][-1]['id']")
check "resolve comment" "$(C -X PATCH $API/api/documents/$DID/comments/$CID/resolve | j "['comments'][-1]['resolved']")" "True"
SG=$(C -X POST $API/api/documents/$DID/suggestions -d '{"suggestedText":"better"}')
SID=$(echo "$SG" | j "['suggestions'][-1]['id']")
check "accept suggestion" "$(C -X PATCH $API/api/documents/$DID/suggestions/$SID -d '{"action":"accept"}' | j "['suggestions'][-1]['status']")" "accepted"
check "metadata survives autosave" "$(C -X PUT $API/api/documents/$DID -d "{\"content\":$(body 'x')}" | j "['content']['__comments'].__len__()")" "1"

echo "== 6. List returns light summaries; tag search"
L=$(C "$API/api/documents?q=second&limit=500")
check "found by tag" "$(echo "$L" | python3 -c "import sys,json;print(any(d['id']=='$DID' for d in json.load(sys.stdin)['data']))")" "True"
ROW=$(echo "$L" | python3 -c "import sys,json;print(json.dumps([d for d in json.load(sys.stdin)['data'] if d['id']=='$DID'][0]))")
check "no body in list" "$(echo "$ROW" | j "['content'] if 'content' in d else 'absent'")" "absent"
check "excerpt" "$(echo "$ROW" | j "['excerpt']")" "x"
check "open comments count" "$(echo "$ROW" | j "['commentsCount']")" "0"
check "mine" "$(echo "$ROW" | j "['mine']")" "True"

echo "== 7. Validation"
check "bad suggestion action" "$(C -o /dev/null -w '%{http_code}' -X PATCH $API/api/documents/$DID/suggestions/$SID -d '{"action":"nope"}')" "400"
TAGS=$(python3 -c 'import json;print(json.dumps({"tags":["t%d"%i for i in range(21)]}))')
check "too many tags" "$(C -o /dev/null -w '%{http_code}' -X PUT $API/api/documents/$DID -d "$TAGS")" "400"
check "no auth" "$(curl -s $R -o /dev/null -w '%{http_code}' $API/api/documents/$DID)" "401"

echo "== 8. Settings, folders, duplicate and .sdoc import"
U=$(C -X PUT $API/api/documents/$DID -d '{"settings":{"font":"serif","width":"wide"}}')
U=$(C -X PUT $API/api/documents/$DID -d '{"settings":{"locked":true}}')
check "settings merged" "$(echo "$U" | j "['settings']['font']")+$(echo "$U" | j "['settings']['locked']")" "serif+True"
check "bad setting rejected" "$(C -o /dev/null -w '%{http_code}' -X PUT $API/api/documents/$DID -d '{"settings":{"font":"comic"}}')" "400"
check "unknown folder rejected" "$(C -o /dev/null -w '%{http_code}' -X PUT $API/api/documents/$DID -d '{"folderId":"00000000-0000-4000-8000-000000000000"}')" "403"
FOLD=$(C -X POST $API/api/folders -d '{"name":"e2e-docs-folder"}' | j "['id']")
check "saved into own folder" "$(C -X PUT $API/api/documents/$DID -d "{\"folderId\":\"$FOLD\"}" | j "['folderId']")" "$FOLD"
check "listed in the folder" "$(C "$API/api/documents?folderId=$FOLD" | j "['data'].__len__()")" "1"
DUP=$(C -X POST $API/api/documents/$DID/duplicate)
DUPID=$(echo "$DUP" | j "['id']")
check "duplicate keeps folder" "$(echo "$DUP" | j "['folderId']")" "$FOLD"
check "duplicate has no comments" "$(echo "$DUP" | j "['content']['__comments'].__len__()")" "0"
SDOC='{"format":"shakes-doc","version":1,"title":"Imported e2e","icon":"rocket:violet","coverUrl":"cover:aurora","tags":["imp"],"settings":{"font":"mono"},"content":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"from sdoc"}]}]},"exportedAt":"2026-01-01T00:00:00Z"}'
IMP=$(C -X POST $API/api/documents/import -d "{\"sdoc\":$SDOC,\"folderId\":\"$FOLD\"}")
IMPID=$(echo "$IMP" | j "['id']")
check "sdoc imported" "$(echo "$IMP" | j "['title']")" "Imported e2e"
check "sdoc cover kept" "$(echo "$IMP" | j "['coverUrl']")" "cover:aurora"
check "invalid sdoc rejected" "$(C -o /dev/null -w '%{http_code}' -X POST $API/api/documents/import -d '{"sdoc":{"format":"other"}}')" "400"
C -o /dev/null -X DELETE $API/api/documents/$DUPID; C -o /dev/null -X DELETE $API/api/documents/$IMPID

echo "== 9. Cleanup"
check "delete" "$(C -o /dev/null -w '%{http_code}' -X DELETE $API/api/documents/$DID)" "200"
check "gone" "$(C -o /dev/null -w '%{http_code}' $API/api/documents/$DID)" "404"
C -o /dev/null -X DELETE $API/api/folders/$FOLD
C -o /dev/null -X DELETE $API/api/drive/trash/item -d "{\"type\":\"folder\",\"id\":\"$FOLD\"}"

echo "== RESULT: $PASS passed, $FAILN failed"
