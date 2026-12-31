"""Makes the sky library (public/skies) from Poly Haven's HDRIs (CC0).

The experiment shows a sky without tone mapping (src/render/renderer.ts, NoToneMapping): what is
brighter than 1 is white. Straight from a camera, half of a sunset is then a white hole, a night is as
bright as a day, and a room is black but for its windows. This script

- brings each picture to a brightness that suits its hour and rolls the highlights off, so that only the
  sun or a lamp itself is white;
- where needed, first brings the regions of a picture closer together in brightness (`span`): a lamp or
  a window is 100 times brighter than the wall beside it, and an overcast sky 25 times brighter than the
  land with the landmarks. Edges and details keep their contrast (a guided filter: He, Sun & Tang 2013);
- turns the brightest direction, or a chosen landmark (`ahead`), to heading 0: straight ahead at the
  start, so that it favours neither arm of a T-maze;
- paints over the few signs that could be read, and passers-by (`blanks`);
- writes half floats with DWAA compression, as sharp as LIMIT bytes allow, and a preview for the designer.
  Before that, detail that nobody can see is taken out: near the poles, where a row has more pixels than
  the picture has detail, and on the ground far below the horizon, which the floor of a maze hides.

One-off tool, not part of the app. It needs OpenEXR, numpy and Pillow in an environment of its own:

    python -m venv venv && venv/Scripts/python -m pip install OpenEXR numpy pillow
    curl -A asset-fetch/1.0 -O https://dl.polyhaven.org/file/ph-assets/HDRIs/exr/2k/<source>_2k.exr   (into raw/)
    venv/Scripts/python -I tools/skies/convert.py raw public/skies

The skies with pixels=1024 come from exr/1k/<source>_1k.exr. It writes <id>.exr, previews/<id>.jpg and
skies.json, the list the scene designer reads. The same originals always give the same files.
"""
import hashlib
import io
import json
import sys
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import OpenEXR
from PIL import Image

LUMA = np.array([0.2126, 0.7152, 0.0722], np.float32)
LIMIT = 540_000
PREVIEW_LIMIT = 64_000


@dataclass(frozen=True)
class Sky:
    id: str
    source: str  # the original's name at Poly Haven
    author: str  # who photographed and edited it, as its page says
    title: str
    kind: str  # 'sky': clouds and sun over an even ground; 'landscape': with land around; 'city'; 'room': inside
    hour: str  # how light it is: a room is 'day' if it is as light as outside by day
    level: float  # median brightness of the upper half after conversion, linear
    note: str  # what it gives an animal, one sentence
    ahead: float | None = None  # what is turned to heading 0, as a share of the original's width; None: the brightest direction
    span: float = 1  # how much of the differences between regions is kept, counted in stops; 1: all
    grey: float = 0  # how much of the colour of the light, as the upper half shows it, is taken out; 1: all
    # Places to paint over: left, top, right, bottom, in pixels of the original, and by how much their rows go down to the right
    blanks: tuple[tuple[int, int, int, int, int], ...] = ()
    pixels: int = 2048


# The first ten stay as they are to the last byte: experiments carry copies of them, and the designer
# knows a sky of the library by its SHA-256 (src/designer/ui/dialogs/SkyDialog.vue)
SKIES = [
    Sky("clear-noon", "kloofendal_43d_clear_puresky", "Greg Zaal", "Clear noon", "sky", "day", 0.24,
        "A high sun in a cloudless sky: one strong direction cue.", pixels=1024),
    Sky("clouds-noon", "kloofendal_48d_partly_cloudy_puresky", "Greg Zaal, Jarod Guest", "Clouds at noon", "sky", "day", 0.32,
        "Scattered clouds all around: many weak direction cues.", pixels=1024),
    Sky("overcast", "kloofendal_overcast_puresky", "Greg Zaal", "Overcast", "sky", "day", 0.42,
        "An even grey sky: almost no direction cue.", pixels=1024),
    Sky("sunrise", "syferfontein_0d_clear_puresky", "Greg Zaal, Jarod Guest", "Sunrise", "sky", "dusk", 0.17,
        "A sun on the horizon: a direction cue at eye level.", pixels=1024),
    Sky("sunset", "belfast_sunset_puresky", "Dimitrios Savva, Greg Zaal, Jarod Guest", "Sunset", "sky", "dusk", 0.30,
        "Warm light on one side, dark clouds on the other.", pixels=1024),
    Sky("dusk", "qwantani_dusk_2_puresky", "Greg Zaal, Jarod Guest", "Dusk", "sky", "dusk", 0.16,
        "A wide glow after sunset, dark opposite.", pixels=1024),
    Sky("night-moon", "kloppenheim_02_puresky", "Greg Zaal, Jarod Guest", "Moonlit night", "sky", "night", 0.022,
        "Stars and a low moon: dim, with one bright direction cue.", pixels=1024),
    Sky("alps-meadow", "alps_field", "Andreas Mischok", "Meadow between mountains", "landscape", "day", 0.24,
        "Mountains on two sides: distal landmarks for open arenas.", pixels=1024),
    Sky("hills-dawn", "kiara_1_dawn", "Greg Zaal", "Hills at dawn", "landscape", "dusk", 0.24,
        "A low ridge all around with one bright gap.", pixels=1024),
    Sky("grassland-noon", "clarens_midday", "Dimitrios Savva, Jarod Guest", "Grassland at noon", "landscape", "day", 0.34,
        "Rolling hills under large clouds.", pixels=1024),

    Sky("forest-fog", "misty_pines", "Greg Zaal", "Forest in fog", "landscape", "day", 0.26,
        "Dark trunks all around: strong flow when turning, few landmarks.", ahead=0.518, span=0.8),
    Sky("forest-edge", "meadow_2", "Sergej Majboroda", "Edge of a wood", "landscape", "day", 0.28,
        "The sun ahead, a wall of trees to the right, low bushes behind."),
    Sky("beach", "spiaggia_di_mondello", "Andreas Mischok", "Beach", "landscape", "day", 0.30,
        "Trees under the sun ahead, the open sea behind."),
    Sky("snow", "snowy_park_01", "Oliksiy Yakovlyev", "Tree in the snow", "landscape", "day", 0.5,
        "A large bare tree ahead, more to the left, an open field to the right.", ahead=0.2575, grey=0.75),
    Sky("desert", "goegap", "Greg Zaal", "Desert", "landscape", "day", 0.26,
        "Rocky hills ahead and behind, an open plain to the left, a high sun."),
    Sky("fog", "misty_farm_road", "Alexander Scholten", "Fields in fog", "landscape", "day", 0.42,
        "A level horizon and almost nothing else: hardly any direction cue."),
    Sky("low-sun", "cape_hill", "Greg Zaal", "Low sun by a mountain", "landscape", "dusk", 0.20,
        "Light from one side only, beside a dark mountain: one strong direction."),

    Sky("four-sides", "cloudy_cliffside_road", "Greg Zaal", "Four different sides", "city", "day", 0.42,
        "The sea ahead, a hill to the right, a hedge behind, a street to the left.", ahead=0.27, span=0.5,
        blanks=((562, 559, 598, 578, 4), (956, 584, 996, 603, -4))),
    Sky("city-square", "piazza_san_marco", "Greg Zaal", "City square", "city", "day", 0.32,
        "A tall tower ahead, a church to its left, long arcades behind.", ahead=0.642,
        blanks=((1325, 499, 1354, 522, 0), (1095, 508, 1107, 521, 0), (866, 508, 874, 518, 0), (877, 509, 882, 520, 0),
                (898, 507, 904, 519, 0), (1855, 508, 1863, 518, 0))),
    Sky("crossroads", "venetian_crossroads", "Greg Zaal", "Crossroads", "city", "day", 0.26,
        "Tall houses with four lanes between them, the sun over the one ahead.", ahead=0.5825, span=0.75,
        blanks=((1006, 304, 1052, 325, 36), (79, 382, 126, 396, 27), (1698, 506, 1712, 521, 0), (1713, 506, 1720, 521, 0),
                (689, 512, 700, 529, 0))),
    Sky("night-city", "rathaus", "Greg Zaal", "City at night", "city", "night", 0.03,
        "A lit town hall ahead and street lamps all around: landmarks at night.", ahead=0.625, span=0.7),

    Sky("white-room", "squash_court", "Greg Zaal, Jarod Guest", "Plain white room", "room", "day", 0.3,
        "Bare white walls: the corners are the cues, besides a gallery behind.", ahead=0.4553),
    Sky("studio", "studio_small_08", "Sergej Majboroda", "White and black studio", "room", "day", 0.11,
        "White walls ahead, black ones behind: the halves differ in brightness.", ahead=0.1655, span=0.7,
        blanks=((1064, 378, 1100, 392, 0),)),
    Sky("hall", "small_hangar_01", "Sergej Majboroda", "Empty hall", "room", "day", 0.22,
        "A bright gate ahead and rows of windows on both sides.", ahead=0.698, span=0.7),
    Sky("laboratory", "vintage_measuring_lab", "Oliksiy Yakovlyev", "Laboratory", "room", "day", 0.3,
        "Windows to the left, a gallery to the right: many cues close by.", ahead=0.7525, span=0.8, grey=0.5),
    Sky("colonnade", "pillars", "Greg Zaal", "Colonnade", "room", "day", 0.24,
        "Light between columns to the right, a wall to the left, trees behind.", ahead=0.325, span=0.75),
    Sky("tunnel", "concrete_tunnel_02", "Andreas Mischok", "Tunnel", "room", "dusk", 0.16,
        "A bright opening ahead and one behind: an axis, but hardly a direction.", ahead=0.597, span=0.7),
    Sky("cave", "small_cave", "Andreas Mischok", "Cave", "room", "dusk", 0.10,
        "Dark rock all around with one bright opening ahead.", ahead=0.612, span=0.7),
]


def srgb(x):
    x = np.clip(x, 0, 1)
    return np.where(x <= 0.0031308, 12.92 * x, 1.055 * np.power(x, 1 / 2.4) - 0.055)


def painted_over(rgb, blanks):
    """The picture with each of the places filled row by row, from the colour at its left end to the one at its right end."""
    rgb = rgb.copy()
    for left, top, right, bottom, slant in blanks:
        rows = np.arange(top, bottom + 1)
        first, last = rgb[rows, left].copy(), rgb[rows + slant, right].copy()
        for column in range(left, right + 1):
            share = (column - left) / (right - left)
            rgb[rows + round(slant * share), column] = first * (1 - share) + last * share
    return rgb


def boxed(x, reach):
    """The mean of the square of `reach` pixels around each pixel; sideways the picture goes on around the horizon."""
    x = np.pad(np.pad(x.astype(np.float64), ((reach, reach), (0, 0)), "edge"), ((0, 0), (reach, reach)), "wrap")
    side = 2 * reach + 1
    for axis in (0, 1):
        total = np.cumsum(np.insert(x, 0, 0, axis), axis)
        end = total.shape[axis]
        x = (np.take(total, range(side, end), axis) - np.take(total, range(end - side), axis)) / side
    return x


def evened(luma, span):
    """The brightness of a picture with the differences between its regions, in stops, reduced to `span` of them."""
    stops = np.log2(np.maximum(luma, 1e-5))
    reach = luma.shape[1] // 64
    mean = boxed(stops, reach)
    variance = boxed(stops * stops, reach) - mean * mean
    # Where the light changes by more than about a stop there is an edge between regions; less is detail within one
    edge = variance / (variance + 1)
    regions = boxed(edge, reach) * stops + boxed(mean * (1 - edge), reach)
    middle = np.median(regions[: len(regions) // 2])
    return np.exp2(stops - (1 - span) * (regions - middle)).astype(np.float32)


def softened(rgb):
    """The picture without the detail nobody can see, which would take most of the file."""
    height, width = rgb.shape[:2]
    elevation = 90 - (np.arange(height) + 0.5) / height * 180
    across = np.arange(width // 2 + 1) / width
    # Near the poles the pixels of a row lie closer together than the rows do
    blur = 0.35 * np.tan(np.radians(np.abs(elevation)))
    waves = np.fft.rfft(rgb.astype(np.float64), axis=1)
    rgb = np.fft.irfft(waves * np.exp(-2 * (np.pi * blur[:, None] * across) ** 2)[..., None], width, axis=1)
    # The ground, from 12 degrees below the horizon down to 62, is blurred more and more, by up to 2 pixels:
    # each row is a mixture of the two nearest of five blurred pictures
    edge = 16
    waves = np.fft.rfft2(np.pad(rgb, ((edge, edge), (0, 0), (0, 0)), "edge"), axes=(0, 1))
    frequency = np.fft.fftfreq(height + 2 * edge)[:, None] ** 2 + across ** 2
    blurred = np.stack([np.fft.irfft2(waves * np.exp(-2 * (np.pi * blur) ** 2 * frequency)[..., None],
                                      (height + 2 * edge, width), axes=(0, 1))[edge:-edge] for blur in (0, 0.5, 1, 1.5, 2)])
    wanted = np.clip((-12 - elevation) / 50, 0, 1) * 4
    first = np.minimum(wanted.astype(int), 3)
    share = (wanted - first)[:, None, None]
    rows = np.arange(height)
    return blurred[first, rows] * (1 - share) + blurred[first + 1, rows] * share


def brightest(luma):
    """The column where a 10 degree window near and above the horizon is brightest."""
    height, width = luma.shape
    # Each row counts by the solid angle it covers
    weight = np.cos((np.arange(height) + 0.5) / height * np.pi - np.pi / 2)[:, None]
    column = (np.minimum(luma, 50) * weight)[: height // 2 + 8].sum(0)
    window = width // 36
    return np.argmax(np.convolve(np.concatenate([column[-window:], column, column[:window]]), np.ones(2 * window + 1), "valid"))


def write_exr(path, rgb, level=None):
    """Writes the picture with DWAA compression, at the format's usual level (45) or another, and says how large it got."""
    header = {"compression": OpenEXR.DWAA_COMPRESSION, "type": OpenEXR.scanlineimage}
    if level:
        header["dwaCompressionLevel"] = float(level)
    with OpenEXR.File(header, {"RGB": rgb}) as f:
        f.write(str(path))
    return path.stat().st_size


def convert(job):
    raw, out, sky = job
    path = Path(raw) / f"{sky.source}_{sky.pixels // 1024}k.exr"
    with OpenEXR.File(str(path)) as f:
        channels = f.channels()
        pixels = channels["RGB" if "RGB" in channels else "RGBA"].pixels[..., :3]
    rgb = painted_over(np.maximum(np.asarray(pixels, np.float32), 0), sky.blanks)
    height, width = rgb.shape[:2]
    if sky.grey:
        light = np.median(rgb[: height // 2].reshape(-1, 3), axis=0)
        rgb = rgb * ((light @ LUMA) / light) ** sky.grey
    luma = rgb @ LUMA
    if sky.span != 1:
        even = evened(luma, sky.span)
        rgb, luma = rgb * (even / np.maximum(luma, 1e-6))[..., None], even
    # three.js puts heading 0 (-z) at a quarter of the image width (equirectUv)
    turned = int(width // 4 - (brightest(luma) if sky.ahead is None else round(sky.ahead * width)))
    rgb = np.roll(rgb, turned, axis=1)
    luma = np.roll(luma, turned, axis=1)

    gain = sky.level / max(float(np.median(luma[: height // 2])), 1e-6)
    rgb, luma = rgb * gain, luma * gain
    # A soft shoulder: linear up to `knee`, then toward 1; very bright places also lose their colour
    knee = 0.55
    rolled = np.where(luma <= knee, luma, 1 - (1 - knee) * np.exp(-(luma - knee) / (1 - knee) / 1.6))
    rgb = rgb * (rolled / np.maximum(luma, 1e-6))[..., None]
    white = np.clip((luma - 1.5) / 6, 0, 1)[..., None]
    rgb = np.clip(rgb * (1 - white) + rolled[..., None] * white, 0, 1)

    out = Path(out)
    exr = out / f"{sky.id}.exr"
    if width == 1024:
        level = None
        rgb = rgb.astype(np.float16)
        write_exr(exr, rgb)
    else:
        rgb = np.clip(softened(rgb), 0, 1).astype(np.float16)
        # Through the animal's lens (75 degrees high) no loss is seen up to a level of about 600, and none
        # in the needles and the rock that need more
        level = next(level for level in range(200, 2000, 50) if write_exr(exr, rgb, level) <= LIMIT)
    picture = Image.fromarray((srgb(rgb.astype(np.float32)) * 255 + 0.5).astype(np.uint8)).resize((1024, 512), Image.LANCZOS)
    for quality in range(88, 40, -4):
        jpeg = io.BytesIO()
        picture.save(jpeg, "JPEG", quality=quality, optimize=True, progressive=True)
        if jpeg.tell() <= PREVIEW_LIMIT:
            break
    (out / "previews" / f"{sky.id}.jpg").write_bytes(jpeg.getvalue())
    print(f"{sky.id:16} {exr.stat().st_size / 1000:6.0f} KB at level {level or 45}, preview {jpeg.tell() / 1000:3.0f} KB at quality {quality}, "
          f"white {np.mean((rgb[: height // 2].astype(np.float32) @ LUMA) > 0.97):.1%} of the upper half", flush=True)
    changes = [
        *([f"{len(sky.blanks)} place{'s' if len(sky.blanks) > 1 else ''} painted over"] if sky.blanks else []),
        *([f"{sky.grey:.0%} of the colour of the light taken out"] if sky.grey else []),
        *([f"differences in brightness between regions reduced to {sky.span:.0%}"] if sky.span != 1 else []),
        f"exposure x{gain:.3g}", "highlights rolled off", f"turned by {turned / width * 360:.0f} degrees", "half floats", "DWAA",
    ]
    return {
        "id": sky.id, "title": sky.title, "kind": sky.kind, "hour": sky.hour, "note": sky.note,
        "file": f"{sky.id}.exr", "preview": f"previews/{sky.id}.jpg",
        "bytes": exr.stat().st_size, "sha256": hashlib.sha256(exr.read_bytes()).hexdigest(),
        "source": {
            "name": sky.source, "author": sky.author, "url": f"https://polyhaven.com/a/{sky.source}", "license": "CC0 1.0",
            "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
            "changes": ", ".join(changes),
        },
    }


if __name__ == "__main__":
    raw, out = sys.argv[1:3]
    (Path(out) / "previews").mkdir(parents=True, exist_ok=True)
    with ProcessPoolExecutor(6) as pool:
        skies = list(pool.map(convert, [(raw, out, sky) for sky in SKIES]))
    text = json.dumps({"$comment": "Made by tools/skies/convert.py; do not edit.", "skies": skies}, indent=2, ensure_ascii=False)
    (Path(out) / "skies.json").write_text(text + "\n", encoding="utf-8", newline="\n")
    weight = sum(p.stat().st_size for p in Path(out).rglob("*") if p.is_file())
    print(f"{len(skies)} skies, {weight / 1e6:.2f} MB with their previews")
