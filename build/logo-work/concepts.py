"""Render three logo concept candidates for Syrudas at 512x512 each,
plus a preview sheet with small-size legibility checks."""
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.path import Path
from matplotlib.patches import PathPatch, FancyBboxPatch, Arc, Circle

BG = '#161b17'      # dark green-black (app icon background)
LIME = '#d7f651'    # brand lime
S = 512             # canvas


def new_canvas():
    fig = plt.figure(figsize=(S / 100, S / 100), dpi=100)
    ax = fig.add_axes([0, 0, 1, 1])
    ax.set_xlim(0, S); ax.set_ylim(S, 0)
    ax.axis('off')
    ax.add_patch(FancyBboxPatch((34, 34), S - 68, S - 68,
                                boxstyle='round,pad=0,rounding_size=118',
                                facecolor=BG, edgecolor='none'))
    return fig, ax


def stroke(ax, verts, codes, lw):
    ax.add_patch(PathPatch(Path(verts, codes), fill=False, edgecolor=LIME,
                           lw=lw, capstyle='round', joinstyle='round'))


def waves(ax, cx, cy, radii, lw, theta=52):
    for r in radii:
        ax.add_patch(Arc((cx, cy), 2 * r, 2 * r, theta1=-theta, theta2=theta,
                         lw=lw, edgecolor=LIME, capstyle='round'))


def concept_a():
    """Bold rounded S with broadcast arcs radiating from its top terminal."""
    fig, ax = new_canvas()
    stroke(ax,
           [(338, 148), (300, 102), (178, 128), (192, 216),
            (204, 282), (338, 272), (342, 348),
            (346, 428), (172, 420), (176, 336)],
           [Path.MOVETO, Path.CURVE4, Path.CURVE4, Path.CURVE4,
            Path.CURVE4, Path.CURVE4, Path.CURVE4,
            Path.CURVE4, Path.CURVE4, Path.CURVE4], 52)
    waves(ax, 338, 148, (58, 102), 26, theta=55)
    return fig


def concept_b():
    """Refined emit-E: clean bold E, dot as middle-bar terminal, two arcs."""
    fig, ax = new_canvas()
    stroke(ax, [(188, 150), (188, 362)], [Path.MOVETO, Path.LINETO], 56)
    stroke(ax, [(188, 150), (330, 150)], [Path.MOVETO, Path.LINETO], 56)
    stroke(ax, [(188, 256), (272, 256)], [Path.MOVETO, Path.LINETO], 56)
    stroke(ax, [(188, 362), (330, 362)], [Path.MOVETO, Path.LINETO], 56)
    ax.add_patch(Circle((352, 256), 26, facecolor=LIME, edgecolor='none'))
    waves(ax, 352, 256, (62, 104), 24)
    return fig


def concept_c():
    """Play/stream triangle with rounded joins emitting broadcast arcs."""
    fig, ax = new_canvas()
    stroke(ax, [(208, 158), (208, 354), (338, 256), (208, 158)],
           [Path.MOVETO, Path.LINETO, Path.LINETO, Path.LINETO], 56)
    tri = Path([(208, 158), (208, 354), (338, 256), (208, 158)],
               [Path.MOVETO, Path.LINETO, Path.LINETO, Path.CLOSEPOLY])
    ax.add_patch(PathPatch(tri, facecolor=LIME, edgecolor='none'))
    waves(ax, 338, 256, (62, 106), 24)
    return fig


for name, fn in [('a', concept_a), ('b', concept_b), ('c', concept_c)]:
    fig = fn()
    fig.savefig(f'D:/projects/app/build/logo-work/concept-{name}.png',
                dpi=100, transparent=True)
    plt.close(fig)

# Preview sheet: each concept at 256px, with 64px and 32px below.
import numpy as np
sheet, saxs = plt.subplots(3, 3, figsize=(9.6, 9.6), dpi=100,
                           gridspec_kw={'width_ratios': [4, 1, 0.5]})
sheet.patch.set_facecolor('#0d100e')
for row, name in enumerate(['a', 'b', 'c']):
    img = plt.imread(f'D:/projects/app/build/logo-work/concept-{name}.png')
    for col, size in enumerate([256, 64, 32]):
        ax = saxs[row][col]
        ax.imshow(img, extent=[0, 512, 512, 0])
        ax.set_xlim(256 - size * 1.1, 256 + size * 1.1)
        ax.set_ylim(256 + size * 1.1, 256 - size * 1.1)
        ax.axis('off')
    saxs[row][0].set_ylabel(name.upper(), color='white', fontsize=16,
                            rotation=0, labelpad=20)
sheet.suptitle('Syrudas logo concepts — 256px / 64px / 32px', color='white',
               fontsize=14)
sheet.savefig('D:/projects/app/build/logo-work/preview-sheet.png', dpi=100,
              facecolor=sheet.get_facecolor(), bbox_inches='tight')
plt.close(sheet)
print('done')
