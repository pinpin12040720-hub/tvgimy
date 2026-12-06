電視 CDP 小工具（放到 HA SSH add-on 的 /root/tvdbg；add-on 重開會清掉）：
  scp -O -o ProxyJump=win7 -P 22222 cdp.js ctxs.js root@192.168.50.248:/root/tvdbg/
HA 上要有 node 22+（apk add nodejs nmap）。埠：nmap -p 30000-65535 --open 192.168.50.25，挑 /json 有回 page 的那個。
