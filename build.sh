#!/bin/sh
# Build the served index.html from src/index.html:
# 1. drop CSS rules no element or script on the page uses (PurgeCSS),
# 2. minify HTML, CSS and JS.
set -e
cd "$(dirname "$0")"
tmp=$(mktemp -d)
python3 - "$tmp" <<'PY'
import re,sys
t=sys.argv[1];s=open('src/index.html').read()
m=re.search(r'<style>(.*?)</style>',s,re.S)
open(t+'/in.css','w').write(m.group(1))
open(t+'/content.html','w').write(s.replace(m.group(0),'<style>/*CSS*/</style>'))
PY
mkdir -p "$tmp/out"
npx -y purgecss@6.0.0 --css "$tmp/in.css" --content "$tmp/content.html" --output "$tmp/out" --safelist html body >/dev/null 2>&1
python3 - "$tmp" <<'PY'
import sys
t=sys.argv[1];s=open(t+'/content.html').read()
open(t+'/purged.html','w').write(s.replace('/*CSS*/',open(t+'/out/in.css').read()))
PY
npx -y html-minifier-terser@7.2.0 \
  --collapse-whitespace --conservative-collapse --remove-comments \
  --minify-css true --minify-js true \
  -o index.html "$tmp/purged.html"
rm -rf "$tmp"

# 3. security headers: a Content-Security-Policy that allows only this page's own inline script (by hash)
python3 - <<'PY'
import re,hashlib,base64,json
s=open('index.html',encoding='utf-8').read()
hs=["'sha256-%s'"%base64.b64encode(hashlib.sha256(m.encode('utf-8')).digest()).decode() for m in re.findall(r'<script>(.*?)</script>',s,re.S)]
csp="; ".join([
 "default-src 'self'",
 "script-src 'self' "+" ".join(hs)+" https://cdn.jsdelivr.net",
 "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
 "font-src 'self' https://fonts.gstatic.com",
 "img-src 'self' data: blob:",
 "media-src 'self'",
 "connect-src 'self' https://*.supabase.co wss://*.supabase.co",
 "frame-ancestors 'none'","base-uri 'self'","form-action 'self'","object-src 'none'","upgrade-insecure-requests"])
sec=[{"key":"Content-Security-Policy","value":csp},
 {"key":"Strict-Transport-Security","value":"max-age=63072000; includeSubDomains; preload"},
 {"key":"X-Content-Type-Options","value":"nosniff"},
 {"key":"X-Frame-Options","value":"DENY"},
 {"key":"Referrer-Policy","value":"strict-origin-when-cross-origin"},
 {"key":"Permissions-Policy","value":"camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()"},
 {"key":"Cross-Origin-Opener-Policy","value":"same-origin"}]
cfg={"cleanUrls":True,"headers":[
 {"source":"/(.*)","headers":sec},
 {"source":"/img/(.*)","headers":[{"key":"Cache-Control","value":"public, max-age=2592000, stale-while-revalidate=86400"}]},
 {"source":"/media/(.*)","headers":[{"key":"Cache-Control","value":"public, max-age=2592000, stale-while-revalidate=86400"}]},
 {"source":"/(tours|config)\\.js","headers":[{"key":"Cache-Control","value":"public, max-age=600, stale-while-revalidate=86400"}]},
 {"source":"/","headers":[{"key":"Cache-Control","value":"public, max-age=0, must-revalidate"}]},
 {"source":"/(.*)\\.html","headers":[{"key":"Cache-Control","value":"public, max-age=0, must-revalidate"}]}]}
open('vercel.json','w').write(json.dumps(cfg,indent=2)+"\n")
print("CSP hashes:",len(hs))
PY
