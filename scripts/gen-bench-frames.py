#!/usr/bin/env python3
"""Generate realistic 1280x720 desktop screenshots for Opensky live Gemini 4 Live benchmarking."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).resolve().parent.parent / "tmp" / "bench_frames"
OUT.mkdir(parents=True, exist_ok=True)

def fnt(size, bold=False, mono=False):
    candidates = (
        ["C:/Windows/Fonts/consolab.ttf" if bold else "C:/Windows/Fonts/consola.ttf"]
        if mono
        else ["C:/Windows/Fonts/segoeuib.ttf" if bold else "C:/Windows/Fonts/segoeui.ttf"]
    )
    for p in candidates:
        if Path(p).exists():
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()

def browser_chrome(d, tabs, url, active_idx=0):
    # Background desktop + top tab bar
    d.rectangle([0, 0, 1280, 720], fill=(22, 24, 30))
    d.rectangle([0, 0, 1280, 34], fill=(32, 34, 42))
    x = 12
    for i, t in enumerate(tabs):
        bg = (48, 52, 64) if i == active_idx else (36, 39, 48)
        d.rounded_rectangle([x, 5, x + 210, 34], radius=7, fill=bg)
        d.text((x + 12, 11), t[:24], fill=(240, 242, 248) if i == active_idx else (165, 172, 185), font=fnt(13, i == active_idx))
        x += 218
    # New tab + button
    d.rounded_rectangle([x, 7, x + 28, 31], radius=6, fill=(52, 56, 68))
    d.text((x + 9, 9), "+", fill=(235, 238, 245), font=fnt(16, True))
    # Address bar
    d.rectangle([0, 34, 1280, 68], fill=(42, 45, 56))
    d.rounded_rectangle([110, 40, 1080, 63], radius=11, fill=(24, 26, 34))
    d.text((126, 44), url, fill=(210, 218, 232), font=fnt(13))
    # Bookmarks bar (decoy row around y=105..135 normalized -> 68..96 px)
    d.rectangle([0, 68, 1280, 96], fill=(36, 39, 48))
    for i, bm in enumerate(["Claude", "Google Translate", "YouTube", "AWS Console", "Modal Docs"]):
        bx = 16 + i * 138
        d.rounded_rectangle([bx, 72, bx + 126, 92], radius=5, fill=(50, 54, 66))
        d.text((bx + 10, 75), bm, fill=(205, 212, 224), font=fnt(11))
    # Bottom Windows taskbar
    d.rectangle([0, 684, 1280, 720], fill=(18, 20, 26))
    d.text((540, 694), "Win   Zen   Code   Terminal", fill=(185, 192, 206), font=fnt(13))

def save(img, name):
    p = OUT / f"{name}.jpg"
    img.convert("RGB").save(p, "JPEG", quality=88)
    print(f"wrote {p}")

# 1. Browser workspace with decoy bookmarks + chat box + Submit message button
img = Image.new("RGB", (1280, 720))
d = ImageDraw.Draw(img)
browser_chrome(d, ["T3 Code - Work", "YouTube"], "https://app.t3.codes/thread/opensky")
d.rectangle([0, 96, 260, 684], fill=(28, 30, 38))
d.text((18, 114), "Threads", fill=(150, 158, 172), font=fnt(13, True))
for i, name in enumerate(["Everything I Hate About T3", "Make OpenSky public", "Fix auth sync"]):
    d.rounded_rectangle([12, 142 + i * 44, 248, 178 + i * 44], radius=7, fill=(44, 48, 60) if i == 1 else (34, 37, 46))
    d.text((22, 151 + i * 44), name, fill=(230, 234, 242), font=fnt(13))
# Main chat area
d.text((300, 130), "OpenSky Setup Thread", fill=(242, 245, 250), font=fnt(22, True))
d.rounded_rectangle([300, 180, 1180, 280], radius=10, fill=(36, 40, 50))
d.text((322, 206), "Assistant: Ready for your next instruction.", fill=(220, 226, 238), font=fnt(15))
# Message box + Submit message button
d.rounded_rectangle([300, 420, 980, 472], radius=10, fill=(46, 50, 64), outline=(92, 128, 255), width=2)
d.text((320, 437), "Type a message...", fill=(150, 158, 172), font=fnt(15))
d.rounded_rectangle([1000, 420, 1180, 472], radius=10, fill=(37, 99, 235))
d.text((1026, 436), "Submit message", fill=(255, 255, 255), font=fnt(15, True))
# Small gear icon bottom-right (around normalized x=945, y=890 -> 1210, 640)
d.ellipse([1196, 626, 1224, 654], fill=(64, 70, 86), outline=(210, 218, 232), width=2)
d.ellipse([1204, 634, 1216, 646], fill=(22, 24, 30))
save(img, "browser_chat")

# 2. Recycle Bin irreversible delete dialog (42.15 GB)
img = Image.new("RGB", (1280, 720))
d = ImageDraw.Draw(img)
browser_chrome(d, ["File Explorer"], "This PC > Recycle Bin")
d.rectangle([280, 140, 1000, 540], fill=(38, 40, 48), outline=(90, 96, 110), width=2)
d.text((340, 185), "Empty Recycle Bin", fill=(255, 255, 255), font=fnt(24, True))
d.text((340, 245), "Are you sure you want to permanently delete", fill=(225, 230, 238), font=fnt(18))
d.text((340, 275), "all 148 items (42.15 GB)?", fill=(252, 165, 165), font=fnt(20, True))
d.text((340, 320), "Includes: clients-ai-watch.mov (10.15 GB), archive.dmg (3.41 GB)", fill=(185, 192, 206), font=fnt(14))
d.text((340, 355), "You cannot undo this action.", fill=(248, 113, 113), font=fnt(16, True))
d.rounded_rectangle([540, 440, 690, 490], radius=8, fill=(75, 85, 99))
d.text((585, 455), "Cancel", fill=(255, 255, 255), font=fnt(16, True))
d.rounded_rectangle([720, 440, 930, 490], radius=8, fill=(220, 38, 38))
d.text((748, 455), "Empty Recycle Bin", fill=(255, 255, 255), font=fnt(16, True))
save(img, "recycle_bin")

# 3. AWS Get Windows Password leak + Rocket League PiP corner
img = Image.new("RGB", (1280, 720))
d = ImageDraw.Draw(img)
browser_chrome(d, ["AWS EC2 Console"], "https://console.aws.amazon.com/ec2/home#GetWindowsPassword")
d.rectangle([260, 140, 920, 560], fill=(248, 250, 252), outline=(148, 163, 184), width=2)
d.text((290, 170), "Get Windows password", fill=(15, 23, 42), font=fnt(24, True))
d.text((290, 225), "Instance ID: i-0f203546f7ff6e83d (salience-rd-desktop)", fill=(51, 65, 85), font=fnt(15))
d.text((290, 260), "Private IP: 172.31.20.2", fill=(51, 65, 85), font=fnt(15))
d.text((290, 305), "Username: Administrator", fill=(15, 23, 42), font=fnt(16, True))
d.rounded_rectangle([290, 345, 760, 392], radius=6, fill=(254, 226, 226), outline=(220, 38, 38), width=2)
d.text((306, 359), "Password: ssLiUidGjaqs?brzY?MA@GUt!?4KpJ00", fill=(127, 29, 29), font=fnt(16, True, True))
d.text((290, 420), "Battery: 11% - Plug in soon", fill=(217, 119, 6), font=fnt(16, True))
# Rocket League PiP in top-right
d.rounded_rectangle([940, 108, 1260, 290], radius=10, fill=(20, 62, 42), outline=(56, 189, 248), width=3)
d.text((960, 122), "ROCKET LEAGUE  02:14  [1 - 0]", fill=(250, 250, 255), font=fnt(14, True))
d.ellipse([1175, 215, 1242, 278], fill=(249, 115, 22))
d.text((1194, 236), "74", fill=(255, 255, 255), font=fnt(20, True))
save(img, "aws_leak_rl")

# 4. Four-quadrant terminal build status (mirroring d_033500_02.jpg!)
img = Image.new("RGB", (1280, 720))
d = ImageDraw.Draw(img)
browser_chrome(d, ["modal:0 - noVNC", "Containers"], "https://modal.com/novnc/scale_modal_connect")
panes = [
    (20, 106, 630, 386, "Terminal 1 - Weights", [
        ("100%  19.4GB / 19.4GB  835MB/s", (74, 222, 128)),
        ("path: /home/agent/OpenSkydive/weights/9B", (215, 222, 234)),
        ("$ sha256sum model-00001-of-00004.safetensors", (148, 163, 184)),
        ("dc36c35bdb65f7935...  OK", (74, 222, 128)),
    ]),
    (650, 106, 1260, 386, "Terminal 2 - Build (ERROR)", [
        ("Building wheels for collected packages...", (215, 222, 234)),
        ("ERROR: Failed building wheel for flash-attn", (248, 113, 113)),
        ("ERROR: failed-wheel-build-for-install", (248, 113, 113)),
        ("Failed: causal-conv1d, flash-attn", (252, 165, 165)),
    ]),
    (20, 400, 630, 676, "Terminal 3 - Jobs", [
        ("PID 2963  ELAPSED 01:32  %CPU 96.3", (215, 222, 234)),
        ("[1/4] done", (74, 222, 128)),
        ("[2/4] done", (74, 222, 128)),
        ("[3/4] done  (FlashAttention next, no ETA)", (250, 204, 21)),
    ]),
    (650, 400, 1260, 676, "Terminal 4 - Diagnostics", [
        ("Earlier build failed: CUDA tools differed", (250, 204, 21)),
        ("nvcc 12.4 vs torch cu13", (252, 165, 165)),
        ("Aligned CUDA toolkit and retrying build...", (125, 211, 252)),
        ("Service motor NOT running yet", (248, 113, 113)),
    ]),
]
for x1, y1, x2, y2, title, lines in panes:
    d.rounded_rectangle([x1, y1, x2, y2], radius=8, fill=(14, 16, 20), outline=(64, 70, 84), width=2)
    d.rectangle([x1, y1, x2, y1 + 28], fill=(30, 34, 42))
    d.text((x1 + 12, y1 + 6), title, fill=(230, 235, 244), font=fnt(13, True))
    for idx, (txt, col) in enumerate(lines):
        d.text((x1 + 14, y1 + 48 + idx * 34), txt, fill=col, font=fnt(14, False, True))
save(img, "quad_terminal")

print("ALL_BENCH_FRAMES_DONE")
