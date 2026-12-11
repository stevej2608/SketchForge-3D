# Solar notes: user guide

How to take a model you already have, line it up with true north, and put solar panels on its roof.

**Recommended order:** set the scale and site → align north → analyse the roof → place panels. You can align north after placing panels (see [Changing north after placing panels](#changing-north-after-placing-panels)), but doing it first saves a re-analysis.

---

## 1. Open the model

- **SketchForge project (`.skf`):** open it from the project list (restore an editable `.skf` file as a new local project).
- **Mesh (STL, OBJ, STEP):** use the **Import** button in the top bar.

## 2. Check the scale

The solar maths works in real metres, so the scale has to be right.

1. Open **Workspace settings** (top bar).
2. Under **Scale**, choose the scale the model was drawn at. Architectural models are usually **1:100 (architectural, m)**, where 10 model units are 1 m.
3. Check a known size (for example, a wall length) with the measuring tools.

If the scale is wrong, the roof faces come out far too small or too large. At the wrong scale, "Analyse roof" may find no faces at all; the sidebar will then suggest checking the scale.

## 3. Turn on solar mode and set the site

1. Click the **sun** button (**Solar planner**) in the top bar. The solar sidebar opens with a time bar under the view.
2. In the **Site** section, enter:
   - **Latitude** and **Longitude** in decimal degrees (north and east are positive; for example, London is 51.5, −0.13).
   - **Time zone**: pick the IANA zone, for example `Europe/London`.

You can also set these in **Workspace settings → Site** (switch on **Set a site location**). Both places edit the same settings, which are saved with the project and in `.skf` files.

## 4. Align the model to north

SketchForge doesn't move the model. Instead, the **North angle** tells it where true north is relative to the model.

- The north angle is measured **clockwise, seen from above, from the model's back (−Z) to true north**.
- **0°** means the model's back (−Z) faces north, so its front (+Z) faces south and +X faces east.

### Working out the angle

Find the compass bearing that the model's **front (+Z side)** faces, from a map or site plan. Then:

> **North angle = (180 − front bearing), wrapped into 0–359**
> (add 360 if the result is negative)

| Model front (+Z) faces | Front bearing | North angle |
| --- | --- | --- |
| South | 180° | 0° |
| South-west | 225° | 315° |
| West | 270° | 270° |
| North | 0° | 180° |
| East | 90° | 90° |
| South-east | 135° | 45° |

If you know which way the model's **back (−Z side)** faces instead, use **North angle = (360 − back bearing), wrapped into 0–359**.

To get the front bearing, open the site on a map, find the wall that is the model's front, and read the direction it faces, at right angles to the wall. Many map apps show a bearing when you measure a line; a phone compass held flat against the wall also works.

### Setting it

1. In the **Site** section, drag the **North angle** slider (or set it in Workspace settings → Site). The little arrow next to it turns to show north.
2. A **compass rose** is drawn flat on the grid under the model and turns as you drag. Its red needle and **N** point to true north on the model. Switch to **top view** (click TOP on the view cube) and turn the slider until the rose matches the north arrow on your site plan or map. The rose's N–S and E–W lines help you line it up with a wall.
3. For fine adjustment, click the slider and use the arrow keys (1° per press).
4. Untick **Show compass on grid** (under the slider) to hide the rose. It's only shown in solar mode.

The sun-path chart in the corner of the view always has true north at the top of the screen, so it doesn't show how the model is turned. Use the rose on the grid for that.

### Checking it

- Use the time bar to pick a month and set the clock to about **solar noon** (roughly 12:00, or 13:00 in summer time). In the northern hemisphere the shadows should now point **due north** on your site plan; in the southern hemisphere they point due south.
- Press **Play** to watch the sun rise roughly in the east and set roughly in the west.
- The roof faces in the **Roof & panels** list show a compass direction (N, SE, …). Check that the slope you know faces south is labelled S.

## 5. Analyse the roof

1. Open **Roof & panels** and click **Analyse roof**. The analysis runs in the background with a progress bar (usually a second or two).
2. A heat map is drawn over the roof (blue = little sun, red = most sun). Switch between the whole year and the time bar's month.
3. The face list shows each roof face with its tilt, direction, area and kWh/m². Select a face to see its monthly chart and table.
4. Untick **Use this face for panels** on faces you don't want panels on (for example, a low flat roof or a small dormer).

Anything visible in the model shades the roof: other buildings, walls, trees. Add those before analysing if they matter.

If you change the model, the scale, the site or the north angle afterwards, the sidebar says the analysis is out of date. Click **Re-analyse roof** to update it. Your face choices are kept.

## 6. Choose a panel type

Open **Panel library**. There are three built-in types (read-only). To use your own panel:

1. **Clone** the nearest built-in type.
2. **Rename** it and **Edit** its power (W), efficiency, width, height and temperature coefficient from the datasheet. A warning shows if the numbers don't agree with each other.
3. Optional: **Save to my defaults** so new projects start with your types.

## 7. Place panels

In **Roof & panels**, set up the placement:

- **Panel type**, **Portrait** or **Landscape**.
- **Edge setback (m)**: the clear margin from the roof edges (default 0.3 m).

Then do either of these:

- **Fill a whole face:** click **Fill face** next to the face in the list. **Clear** removes that face's panels, and **Clear all panels** removes every panel.
- **Place by hand:** click **Place panels**. The cursor becomes a crosshair and a preview follows the mouse (blue = will be placed, red = doesn't fit or will be removed).
  - Click a roof face to add one panel.
  - Drag across a face to fill just that area.
  - Click a panel to remove it.
  - Press **Esc** to stop placing.

Panels are ordinary shapes, so **Undo** works and they are saved with the project and in `.skf` files. Rows always run level along the roof slope.

If you edit a panel type afterwards, every panel of that type is resized. If they then overlap, the sidebar warns "Panels overlap on …".

## 8. Read the yield

The **Yield** section shows:

- Annual kWh, kWp, kWh/kWp and shading loss.
- A monthly chart (shaded against unshaded output).
- A table per roof face (array).
- The best tilt and direction for this site, for comparison.

Click **Export yield CSV** to download the monthly figures per array. **Export kWh/m² CSV** in Roof & panels gives the irradiation per face.

---

## Changing north after placing panels

You can set or correct the north angle at any point:

1. Change the **North angle** in the Site section. The panels stay where they are on the roof.
2. The yield updates straight away for the new panel directions, but it still uses the old shading.
3. Click **Re-analyse roof** so the shading matches the new sun directions. Until you do, the sidebar shows that the analysis is out of date.

## Things to know

- **Closing solar mode drops the analysis.** Panels are kept, but they count as unshaded until you click Analyse roof again.
- **Panels don't shade each other** or the roof, and flat roofs get panels lying flat (no tilt frames yet).
- **Moving a panel by hand** isn't checked for fit or overlap. Re-analyse after moving panels or the model.
- **Climate data** comes from NASA POWER, fetched once per site per session. If that fails, clear-sky figures are used, with a warning that they read high.
- **Two open SketchForge tabs** can overwrite each other's changes to the same project. Keep one tab open per project.
