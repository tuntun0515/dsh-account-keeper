# -*- coding: utf-8 -*-
"""从本机 Chrome 的已登录 Cookie 库，导入「账号保活」支持的平台 Cookie。

用法：
    py -3.14 import_cookies.py            # 只导入，不覆盖已有绑定
    py -3.14 import_cookies.py --force    # 覆盖已有绑定
    py -3.14 import_cookies.py --list     # 只看有哪些平台的 Cookie（不写入）

- 只读取 Chrome（%LOCALAPPDATA%\\Google\\Chrome\\User Data\\*\\Network\\Cookies）里
  域名属于 12 个内置平台的 Cookie；别的站一律不读、不存、不打印值。
- 值用 Windows DPAPI 解 Chrome 的 master key + AES-GCM；v20 app-bound 加密无法解，跳过并计数。
- 输出只列平台、Cookie 个数、Cookie 名，不打印值。
- 写入 E:\\快点阅读\\插件数据\\dsh-account-keeper\\accounts.json（知识库之外）。
"""
import base64, ctypes, ctypes.wintypes as wt, glob, io, json, os, shutil, sqlite3, sys, tempfile, time

LOCAL = os.environ.get("LOCALAPPDATA", "")
CHROME_ROOT = os.path.join(LOCAL, "Google", "Chrome", "User Data")
STATE = r"E:\快点阅读\插件数据\dsh-account-keeper\accounts.json"
DOMAINS = {
    "bilibili": ["bilibili.com"],
    "xiaohongshu": ["xiaohongshu.com"],
    "douyin": ["douyin.com"],
    "kuaishou": ["kuaishou.com"],
    "fanqie": ["fanqienovel.com", "changdunovel.com"],
    "qimao": ["qimao.com"],
    "qqread": ["book.qq.com", "write.qq.com", "m.book.qq.com", "qq.com"],
    "qidian": ["qidian.com", "write.qq.com"],
    "jinjiang": ["jjwxc.net", "jjwxc.com"],
    "zhihu": ["zhihu.com"],
    "zhangyue": ["zhangyue.com"],
    "baidu": ["baidu.com"],
}

class DATA_BLOB(ctypes.Structure):
    _fields_ = [("cbData", wt.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]

def dpapi_unprotect(data: bytes) -> bytes:
    buf = ctypes.create_string_buffer(data, len(data))
    blobin = DATA_BLOB(len(data), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char)))
    blobout = DATA_BLOB()
    if not ctypes.windll.crypt32.CryptUnprotectData(ctypes.byref(blobin), None, None, None, None, 0, ctypes.byref(blobout)):
        raise OSError("CryptUnprotectData failed")
    out = ctypes.string_at(blobout.pbData, blobout.cbData)
    ctypes.windll.kernel32.LocalFree(blobout.pbData)
    return out

def get_master_key(profile_root: str):
    ls = os.path.join(profile_root, "Local State")
    st = json.load(io.open(ls, "r", encoding="utf-8"))
    enc = base64.b64decode(st["os_crypt"]["encrypted_key"])
    assert enc[:5] == b"DPAPI", "unexpected encrypted_key prefix"
    return dpapi_unprotect(enc[5:])

def decrypt_value(master, blob: bytes):
    if not blob:
        return ""
    if blob[:3] in (b"v10", b"v11"):
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        try:
            return AESGCM(master).decrypt(blob[3:15], blob[15:], None).decode("utf-8")
        except Exception:
            return None
    if blob[:3] == b"v20":
        return None  # app-bound encryption
    try:
        return blob.decode("utf-8")
    except Exception:
        return None

def platform_of(host: str):
    h = (host or "").lstrip(".").lower()
    best = None
    for pid, doms in DOMAINS.items():
        for d in doms:
            if h == d or h.endswith("." + d):
                if best is None or len(d) > len(best[1]):
                    best = (pid, d)
    return best[0] if best else None

def main():
    force = "--force" in sys.argv
    list_only = "--list" in sys.argv
    profiles = [os.path.dirname(os.path.dirname(p)) for p in glob.glob(os.path.join(CHROME_ROOT, "*", "Network", "Cookies"))]
    if not profiles:
        print("未找到 Chrome Cookie 库"); return
    now_chrome = (int(time.time()) + 11644473600) * 1000000
    merged = {}
    for prof in profiles:
        ck = os.path.join(prof, "Network", "Cookies")
        tmp = os.path.join(tempfile.gettempdir(), "ak_chrome_cookies_%d.db" % os.getpid())
        try:
            shutil.copy2(ck, tmp)
        except Exception as e:
            print("[跳过] %s（文件被占用，关掉 Chrome 再试）：%s" % (ck, str(e)[:60])); continue
        try:
            master = get_master_key(os.path.dirname(os.path.dirname(ck + "/..")) if False else CHROME_ROOT)
        except Exception as e:
            print("master key 失败:", e); continue
        con = sqlite3.connect(tmp); cur = con.cursor()
        rows = cur.execute("select host_key, name, value, encrypted_value, expires_utc from cookies").fetchall()
        con.close(); os.remove(tmp)
        undecodable = 0
        for host, name, val, enc, exp in rows:
            pid = platform_of(host)
            if not pid: continue
            if exp and exp < now_chrome: continue
            if not val:
                v = decrypt_value(master, enc)
                if v is None: undecodable += 1; continue
                val = v
            if not val: continue
            # 同名同域去重，后写覆盖
            merged.setdefault(pid, {})[(host.lower(), name)] = val
        print("profile %s：可解密平台的 Cookie → %s（无法解密 %d 条）" % (os.path.basename(prof), ", ".join(sorted({platform_of(r[0]) for r in rows if platform_of(r[0])})) or "无", undecodable))
    out = {}
    for pid, kv in merged.items():
        # 更具体的域优先排在前面
        items = sorted(kv.items(), key=lambda it: (-len(it[0][0]), it[0][1]))
        out[pid] = "; ".join("%s=%s" % (n, v) for (_, n), v in items)
        print("  %s: %d 个 Cookie（%s）" % (pid, len(kv), ", ".join(sorted({n for (_, n) in kv})[:10])))
    if list_only:
        return
    if not out:
        print("没有可导入的平台 Cookie。"); return
    st = {"auto": {"enabled": True, "intervalHours": 12}, "accounts": {}, "custom": []}
    if os.path.exists(STATE):
        try: st = json.load(io.open(STATE, "r", encoding="utf-8"))
        except Exception: pass
    st.setdefault("accounts", {}); st.setdefault("custom", []); st.setdefault("auto", {"enabled": True, "intervalHours": 12})
    imported = []
    for pid, cookie in out.items():
        if pid in st["accounts"] and st["accounts"][pid].get("cookie") and not force:
            continue
        st["accounts"][pid] = {"platform": pid, "label": "导入自 Chrome", "cookie": cookie, "enabled": True, "status": "unknown", "lastNote": "已从本机 Chrome 导入登录 Cookie（未验证）"}
        imported.append(pid)
    os.makedirs(os.path.dirname(STATE), exist_ok=True)
    io.open(STATE, "w", encoding="utf-8").write(json.dumps(st, ensure_ascii=False, indent=2))
    print("已写入 %s：新增/覆盖 %s" % (STATE, ", ".join(imported) or "无（已有绑定，用 --force 覆盖）"))

if __name__ == "__main__":
    main()
