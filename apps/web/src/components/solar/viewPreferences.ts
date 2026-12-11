// Solar view choices that belong to the user rather than the project, saved in this
// browser so they hold the next time the solar panel is opened.

const COMPASS_KEY = "sketchforge.solar.showCompass";

/** Whether the compass rose is drawn on the grid; on until the user turns it off. */
export function readShowCompass(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(COMPASS_KEY) !== "false";
  } catch {
    return true;
  }
}

export function writeShowCompass(show: boolean): void {
  try {
    window.localStorage.setItem(COMPASS_KEY, show ? "true" : "false");
  } catch {
    // Storage full or blocked: the choice lasts until the panel is closed.
  }
}
