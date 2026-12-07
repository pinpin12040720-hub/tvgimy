# Build + sign 劇迷 TV (TvGimyLnch.wgt), then regenerate the on-TV installer scripts.
#   python app/build.py      (needs node, tizen.js in %TEMP%\tbsrc\tizen.js, cert in ~/kenneth/tizen-cert)
import json, os, re, shutil, subprocess
here = os.path.dirname(os.path.abspath(__file__))
src, out = os.path.join(here, "src"), os.path.join(here, "build")
shutil.rmtree(out, ignore_errors=True); os.makedirs(out)
loader = open(os.path.join(here, "..", "dist", "loader.js"), encoding="utf-8").read()
for f in os.listdir(src):
    if f == "service.js":
        s = open(os.path.join(src, f), encoding="utf-8").read()
        assert "'%LOADER%'" in s
        ver = re.search(r'<widget[^>]* version="([^"]+)"', open(os.path.join(src, "config.xml"), encoding="utf-8").read()).group(1)
        open(os.path.join(out, f), "w", encoding="utf-8", newline="\n").write(s.replace("'%LOADER%'", json.dumps(loader)).replace("%VERSION%", ver))
    else:
        shutil.copy(os.path.join(src, f), out)
cert = os.path.expanduser("~/kenneth/tizen-cert")
cli = os.path.join(os.environ["TEMP"], "tbsrc", "tizen.js", "cli.js")
subprocess.run(["node", cli, "build", ".", "-t", "wgt", "-o", os.path.join(here, "TvGimyLnch.wgt"), "--author", os.path.join(cert, "author.p12"),
                "--authorPwd", open(os.path.join(cert, "author.pw")).read().strip(), "-p", "public"], cwd=out, check=True)
subprocess.run(["python", os.path.join(here, "make_svc.py")], check=True)
