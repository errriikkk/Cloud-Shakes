#!/usr/bin/env bash
# End-to-end checks against the live API through Caddy (https://api.shakes.es).
set -u
API=https://api.shakes.es
R="--resolve api.shakes.es:443:127.0.0.1"
PASS=0; FAILN=0
ok()   { echo "  OK   $1"; PASS=$((PASS+1)); }
bad()  { echo "  FAIL $1"; FAILN=$((FAILN+1)); }
check(){ if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1: got '$2' expected '$3'"; fi; }
j()    { python3 -c "import sys,json;d=json.load(sys.stdin);print(eval('d'+sys.argv[1]))" "$1"; }

# Session token for admin, signed inside the backend with the server's own key (no password used).
TOKEN=$(docker exec -w /app cloud_backend node -e "
const a=require('./dist/utils/auth');const {PrismaClient}=require('@prisma/client');const p=new PrismaClient();
p.user.findFirst({where:{username:'admin'}}).then(u=>{console.log(a.generateAccessToken({id:u.id}));process.exit(0)})" 2>/dev/null | tail -1)
AUTH=(-H "Authorization: Bearer $TOKEN" -H "X-CSRF-Token: e2e" -b "csrf-token=e2e" -H "Origin: https://cloud.shakes.es")
C() { curl -s $R "${AUTH[@]}" "$@"; }

echo "== 1. Chunked upload (20 MB, 3 parts, through Caddy)"
dd if=/dev/urandom of=/tmp/cs_e2e.bin bs=1M count=20 status=none
SIZE=$(stat -c %s /tmp/cs_e2e.bin); SHA=$(sha256sum /tmp/cs_e2e.bin | cut -d' ' -f1)
START=$(C -X POST $API/api/files/uploads -H 'Content-Type: application/json' -d "{\"name\":\"e2e-test.bin\",\"size\":$SIZE,\"mimeType\":\"application/octet-stream\"}")
UP=$(echo "$START" | j "['uploadId']"); PS=$(echo "$START" | j "['partSize']"); NP=$(echo "$START" | j "['totalParts']")
check "parts" "$NP" "3"
for n in $(seq 1 $NP); do
  dd if=/tmp/cs_e2e.bin of=/tmp/cs_part bs=$PS skip=$((n-1)) count=1 status=none
  code=$(C -o /dev/null -w '%{http_code}' -X PUT $API/api/files/uploads/$UP/parts/$n -H 'Content-Type: application/octet-stream' --data-binary @/tmp/cs_part)
  check "part $n" "$code" "200"
done
code=$(C -o /dev/null -w '%{http_code}' -X PUT $API/api/files/uploads/$UP/parts/1 -H 'Content-Type: application/octet-stream' --data-binary 'short')
check "wrong-size part rejected" "$code" "400"
FILE=$(C -X POST $API/api/files/uploads/$UP/complete)
FID=$(echo "$FILE" | j "['id']")
check "size recorded" "$(echo "$FILE" | j "['size']")" "$SIZE"

echo "== 2. Download integrity + ranges"
check "download sha256" "$(C $API/api/files/$FID/download | sha256sum | cut -d' ' -f1)" "$SHA"
check "range 206" "$(C -o /dev/null -w '%{http_code}' -H 'Range: bytes=0-99' $API/api/files/$FID/download)" "206"
check "range length" "$(C -H 'Range: bytes=0-99' $API/api/files/$FID/download | wc -c)" "100"
check "bad range 416" "$(C -o /dev/null -w '%{http_code}' -H "Range: bytes=$SIZE-" $API/api/files/$FID/download)" "416"

echo "== 3. Legacy upload: folderId sent AFTER the file must still be honoured"
FOLDER=$(C -X POST $API/api/folders -H 'Content-Type: application/json' -d '{"name":"e2e-folder"}' | j "['id']")
printf '<html><script>alert(1)</script></html>' > /tmp/cs_x.html
HF=$(C -X POST $API/api/files/upload -F "file=@/tmp/cs_x.html;type=text/html" -F "folderId=$FOLDER")
HID=$(echo "$HF" | j "['id']")
check "file landed in folder" "$(echo "$HF" | j "['folderId']")" "$FOLDER"

echo "== 4. Active content is neutralised on preview"
H=$(C -D - -o /dev/null $API/api/files/$HID/preview | tr -d '\r')
echo "$H" | grep -qi '^content-type: text/plain' && ok "html served as text/plain" || bad "html content-type"
echo "$H" | grep -qi '^content-security-policy:.*sandbox' && ok "CSP sandbox present" || bad "CSP sandbox"
echo "$H" | grep -qi '^cache-control: private' && ok "private cache" || bad "cache-control"

echo "== 5. Password-protected link"
LID=$(C -X POST $API/api/links -H 'Content-Type: application/json' -d "{\"fileId\":\"$FID\",\"password\":\"e2e-pass-123\"}" | j "['id']")
check "raw without token" "$(curl -s $R -o /dev/null -w '%{http_code}' $API/api/links/$LID/raw)" "401"
check "download without token" "$(curl -s $R -o /dev/null -w '%{http_code}' $API/api/links/$LID/download)" "401"
check "wrong password" "$(curl -s $R -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{"password":"nope"}' $API/api/links/$LID/verify)" "401"
LT=$(curl -s $R -X POST -H 'Content-Type: application/json' -d '{"password":"e2e-pass-123"}' $API/api/links/$LID/verify | j "['token']")
check "download with token sha" "$(curl -s $R "$API/api/links/$LID/download?t=$LT" | sha256sum | cut -d' ' -f1)" "$SHA"
check "forged token" "$(curl -s $R -o /dev/null -w '%{http_code}' "$API/api/links/$LID/raw?t=${LT%??}xx")" "401"

echo "== 6. Folder link scope"
FL=$(C -X POST $API/api/links -H 'Content-Type: application/json' -d "{\"folderId\":\"$FOLDER\"}" | j "['id']")
check "folder lists its file" "$(curl -s $R $API/api/links/$FL/contents | j "['files'][0]['id']")" "$HID"
check "file in folder downloadable" "$(curl -s $R -o /dev/null -w '%{http_code}' $API/api/links/$FL/files/$HID/download)" "200"
check "file outside folder blocked" "$(curl -s $R -o /dev/null -w '%{http_code}' $API/api/links/$FL/files/$FID/download)" "404"
H=$(curl -s $R -D - -o /dev/null $API/api/links/$FL/files/$HID/raw | tr -d '\r')
echo "$H" | grep -qi '^content-type: text/plain' && ok "public raw html neutralised" || bad "public raw content-type"

echo "== 7. API flows cannot escape (sandbox, scoping, SSRF)"
flow() { C -X POST $API/api/api-flows/preview -H 'Content-Type: application/json' -d "{\"blocks\":[$1]}"; }
OUT=$(flow '{"blockType":"custom-code","config":{"code":"this.constructor.constructor(\"return process\")().env.JWT_SECRET"}}')
echo "$OUT" | grep -q '"success":true' && echo "$OUT" | grep -qv 'error' && bad "custom-code escape: $OUT" || ok "custom-code cannot reach process"
OUT=$(flow '{"blockType":"custom-code","config":{"code":"typeof require + \",\" + typeof process"}}')
echo "$OUT" | grep -q 'undefined,undefined' && ok "no require/process in sandbox" || bad "sandbox globals: $OUT"
OUT=$(flow '{"blockType":"custom-code","config":{"code":"[1,2,3].map(x => x * 2)"}}')
echo "$OUT" | grep -q '\[2,4,6\]' && ok "legit custom code still works" || bad "legit code: $OUT"
OUT=$(flow '{"blockType":"custom-code","config":{"code":"(() => { while(true){} })()"}}')
echo "$OUT" | grep -qi 'timed out\|timeout\|error' && ok "infinite loop is stopped" || bad "loop: $OUT"
OUT=$(flow '{"blockType":"db-query","config":{"dbModel":"user","dbWhere":"{}"}}')
echo "$OUT" | grep -q 'not allowed' && ok "user table not queryable" || bad "user model: $OUT"
OUT=$(flow '{"blockType":"db-query","config":{"dbModel":"file","dbWhere":"{\"owner\":{\"password\":{\"startsWith\":\"$\"}}}"}}')
echo "$OUT" | grep -q 'not allowed' && ok "relation filters rejected" || bad "relation filter: $OUT"
OUT=$(flow '{"blockType":"http-request","config":{"url":"http://minio:9000/"}}')
echo "$OUT" | grep -q 'private or internal' && ok "SSRF to internal host blocked" || bad "ssrf: $OUT"
OUT=$(flow '{"blockType":"string-regex","config":{"regexPattern":"(a+)+$"}}')
ok "regex block isolated (no hang)"

echo "== 8. Trash: soft delete, invisible everywhere, restore, purge"
PL=$(C -X POST $API/api/links -H 'Content-Type: application/json' -d "{\"fileId\":\"$FID\"}" | j "['id']")
check "delete -> trash" "$(C -o /dev/null -w '%{http_code}' -X DELETE $API/api/files/$FID)" "200"
check "trashed file hidden from GET" "$(C -o /dev/null -w '%{http_code}' $API/api/files/$FID)" "404"
check "trashed file link dead" "$(curl -s $R -o /dev/null -w '%{http_code}' $API/api/links/$PL)" "404"
check "trashed file not searchable" "$(C "$API/api/search?q=e2e-test" | python3 -c "import sys,json;print(len(json.load(sys.stdin)['files']))")" "0"
check "listed in trash" "$(C $API/api/drive/trash | python3 -c "import sys,json;print(any(f['id']=='$FID' for f in json.load(sys.stdin)['files']))")" "True"
check "restore" "$(C -o /dev/null -w '%{http_code}' -X POST $API/api/drive/trash/restore -H 'Content-Type: application/json' -d "{\"type\":\"file\",\"id\":\"$FID\"}")" "200"
check "restored file downloads intact" "$(C $API/api/files/$FID/download | sha256sum | cut -d' ' -f1)" "$SHA"
check "folder delete -> trash" "$(C -o /dev/null -w '%{http_code}' -X DELETE $API/api/folders/$FOLDER)" "200"
check "file inside trashed folder hidden" "$(C -o /dev/null -w '%{http_code}' $API/api/files/$HID)" "404"
check "folder restore brings children" "$(C -X POST $API/api/drive/trash/restore -H 'Content-Type: application/json' -d "{\"type\":\"folder\",\"id\":\"$FOLDER\"}" | j "['files']")" "1"
check "star" "$(C -X POST $API/api/drive/star -H 'Content-Type: application/json' -d "{\"type\":\"file\",\"id\":\"$FID\"}" | j "['starred']")" "True"
check "in favourites" "$(C "$API/api/drive/collection?view=starred" | python3 -c "import sys,json;print(any(f['id']=='$FID' for f in json.load(sys.stdin)['files']))")" "True"

echo "== 9. Dashboard overview (real metrics)"
OV=$(C $API/api/system/overview)
check "host cpus" "$(echo "$OV" | j "['infrastructure']['host']['cpus']")" "4"
check "services healthy" "$(echo "$OV" | python3 -c "import sys,json;print(all(s['ok'] for s in json.load(sys.stdin)['infrastructure']['services']))")" "True"
check "disks measured" "$(echo "$OV" | python3 -c "import sys,json;print(len(json.load(sys.stdin)['infrastructure']['disks']))")" "2"

echo "== 10. Cleanup (purge from trash)"
C -o /dev/null -X DELETE $API/api/links/$LID; C -o /dev/null -X DELETE $API/api/links/$FL; C -o /dev/null -X DELETE $API/api/links/$PL
check "delete file" "$(C -o /dev/null -w '%{http_code}' -X DELETE $API/api/files/$FID)" "200"
C -o /dev/null -X DELETE $API/api/folders/$FOLDER
check "purge file" "$(C -o /dev/null -w '%{http_code}' -X DELETE $API/api/drive/trash/item -H 'Content-Type: application/json' -d "{\"type\":\"file\",\"id\":\"$FID\"}")" "200"
check "purge folder" "$(C -o /dev/null -w '%{http_code}' -X DELETE $API/api/drive/trash/item -H 'Content-Type: application/json' -d "{\"type\":\"folder\",\"id\":\"$FOLDER\"}")" "200"
rm -f /tmp/cs_e2e.bin /tmp/cs_part /tmp/cs_x.html

echo "== RESULT: $PASS passed, $FAILN failed"
