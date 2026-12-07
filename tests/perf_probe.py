# -*- coding: utf-8 -*-
"""smoothness probe on the current TV page: frame drops + key handling while real remote keys are sent,
and how chatty the page console is (every console call goes over CDP to the 劇迷 TV service)"""
import json, sys, threading, time
import tvlocal as T
sys.stdout.reconfigure(encoding="utf-8")
port = int(sys.argv[1]) if len(sys.argv) > 1 else None
keys = sys.argv[2].split(",") if len(sys.argv) > 2 else ["KEY_RIGHT"] * 4 + ["KEY_DOWN"] * 2 + ["KEY_LEFT"] * 3 + ["KEY_UP"] * 2
c = T.CDP(port)
c.eval("""(function(){var P=window.__perf={fr:[],keys:[],con:0};var last=performance.now();
function f(t){P.fr.push(t-last);last=t;if(P.fr.length<3000)requestAnimationFrame(f)}requestAnimationFrame(f);
addEventListener('keyup',function(e){var t0=performance.now();P.keys.push({k:e.keyCode,t:Math.round(t0)});requestAnimationFrame(function(){P.keys[P.keys.length-1].paint=Math.round(performance.now()-t0)})},true);
['log','info','warn','error','debug'].forEach(function(n){var o=console[n];console[n]=function(){P.con++;return o.apply(console,arguments)}});return 1})()""")
for k in keys:
    T.key(k)
time.sleep(1)
r = c.eval("""(function(){var P=window.__perf,fr=P.fr.slice(1),long=fr.filter(function(d){return d>34}),s=fr.reduce(function(a,b){return a+b},0);
return {secs:Math.round(s/1000),frames:fr.length,fps:Math.round(fr.length/(s/1000)),long:long.length,worst:fr.slice().sort(function(a,b){return b-a}).slice(0,5).map(Math.round),
keys:P.keys.length,paint:P.keys.map(function(k){return k.paint}),console_calls:P.con,url:location.href.slice(0,60)}})()""")
print(json.dumps(r, ensure_ascii=False))
