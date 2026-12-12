"""Step 5: pack the twin into compact JSON for the viewer (zlib + base64 arrays, ~80-100 KB for a large school)."""
import base64, json, zlib, cv2

def pack(net, img, out_json, out_img_b64=None):
    d = {k: v for k, v in net.items() if k not in ("grid", "disp", "width")}
    for k in ("grid", "disp", "width"):
        d[k] = base64.b64encode(zlib.compress(net[k].tobytes(), 9)).decode()
    json.dump(d, open(out_json, "w"))
    if out_img_b64:
        ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 80])
        open(out_img_b64, "w").write(base64.b64encode(buf).decode())
    return d

def viewer(packed_json, img_b64_path, template, out_html):
    t = open(template).read().replace("__DATA__", open(packed_json).read()).replace("__IMG__", open(img_b64_path).read())
    open(out_html, "w").write(t)
