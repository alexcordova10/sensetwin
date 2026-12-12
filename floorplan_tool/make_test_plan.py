"""Synthetic school floor plan for tests (so no real school layout is ever committed).
Draws: an L-shaped hallway, classrooms on both sides with door SWINGS (no gaps), a gym, a cafeteria,
printed labels, colored stickers, and a legend box on the right (crop it off with --crop)."""
import cv2, numpy as np
W, H = 2000, 1125
img = np.full((H, W, 3), 255, np.uint8)
K = (40, 40, 40); T = 3
def room(x0, y0, x1, y1, label, door_side, door_at):
    cv2.rectangle(img, (x0, y0), (x1, y1), K, T)
    cv2.putText(img, label, (x0+12, (y0+y1)//2+8), cv2.FONT_HERSHEY_SIMPLEX, 0.7, K, 2)
    # door swing: a short leaf + arc drawn INSIDE the room, wall left closed (like real evacuation maps)
    if door_side == "bottom":
        cv2.line(img, (door_at, y1), (door_at, y1-28), K, 1)
        cv2.ellipse(img, (door_at, y1), (28, 28), 0, 270, 360, K, 1)
    else:
        cv2.line(img, (door_at, y0), (door_at, y0+28), K, 1)
        cv2.ellipse(img, (door_at, y0), (28, 28), 0, 0, 90, K, 1)
# outer building outline
cv2.rectangle(img, (100, 100), (1500, 1000), K, 6)
# top row of classrooms above hallway (hallway y 330..400)
xs = list(range(100, 1100, 125))
for i, x in enumerate(xs):
    room(x, 100, x+125, 330, f"{101+i}", "bottom", x+60)
# bottom row of classrooms below hallway
for i, x in enumerate(xs):
    room(x, 400, x+125, 620, f"{121+i}", "top", x+60)
# vertical hallway x 1100..1170 from 100 to 1000 (open space between rooms)
cv2.line(img, (1100, 620), (1100, 1000), K, T); cv2.line(img, (1100, 100), (1100, 330), K, T)
# gym and cafeteria on the right of the vertical hallway
room(1170, 100, 1500, 520, "GYM", "top", 1200)
cv2.rectangle(img, (1230, 200), (1440, 420), (120, 120, 120), 1)        # court lines
room(1170, 520, 1500, 1000, "CAFETERIA", "top", 1300)
# lower-left block: library + offices
room(100, 620, 600, 1000, "LIBRARY", "top", 300)
for i, x in enumerate(range(600, 1100, 125)):
    room(x, 620, x+125, 1000, f"OFF {i+1}", "top", x+60)
# colored stickers (should be ignored as walls)
for (x, y) in [(300, 360), (700, 220), (1330, 300), (900, 365)]:
    cv2.circle(img, (x, y), 22, (0, 140, 255), -1)
# legend panel (to be cropped)
cv2.rectangle(img, (1600, 80), (1980, 400), K, 2)
cv2.putText(img, "LEGEND", (1650, 140), cv2.FONT_HERSHEY_SIMPLEX, 1.2, K, 3)
cv2.imwrite("test_plan.png", img)
print("wrote test_plan.png")
