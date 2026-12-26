// The Export menu in the top bar: the story as one markdown file, the cards as one zip, and the next project. The menu is a
// <details> element in index.html; this gives its buttons their work and closes it. (The project file is the Save button's.)
// Only the next project calls the model: it asks who the characters are now, then downloads.
import { storyMarkdown, storyFileName, cardFiles, cardsZipName, nextFileName } from "./exporting.js";
import { nextProject } from "./nextstory.js";
import { updateCharacters } from "./client.js";
import { instanceName, projectSnapshot } from "./logic.js";
import { chapterInfo } from "./plan.js";
import { makeZip } from "./zip.js";
import { section, fill } from "./text.js";

export const STRINGS = section("export");

// Hands the browser a file. The page works from a file name and its contents, so there is nothing to keep.
export function download(name, data, type) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([data], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

// The next project: the model's word on the characters first (the progress bar and Stop are the header's), then the download. A call
// that fails or is stopped downloads nothing. hooks as for mountExportMenu, and client() and errorText(error).
export async function exportNext(hooks, project, save = download) {
  const result = await updateCharacters(hooks.client(), hooks.schema(), project).done;
  if (hooks.getProject() !== project) return;          // another project was opened meanwhile
  if (!result.ok) {
    if (result.error) hooks.notice(hooks.errorText(result.error), result.error.kind === "stopped" ? "" : "notice-bad");
    return;
  }
  const next = nextProject(hooks.schema(), project, result.characters);
  if (!next) return;
  const file = nextFileName(project);
  save(file, projectSnapshot(hooks.schema(), next), "application/json");
  const names = result.failed.map((id) => instanceName(next.characters.find((c) => c.id === id) ?? {}) || id);
  if (names.length) hooks.notice(fill(STRINGS.nextPartly, { file, names: names.join(", ") }), "notice-bad");
  else hooks.notice(fill(STRINGS.nextDone, { file }));
}

// hooks: {schema(), getProject(), client(), errorText(error), notice(text, kind)}
export function mountExportMenu(menu, hooks) {
  const EXPORTS = {
    story: (project) => download(storyFileName(project), storyMarkdown(project), "text/markdown"),
    cards: (project) => download(cardsZipName(project), makeZip(cardFiles(hooks.schema(), project)), "application/zip"),
    next: (project) => exportNext(hooks, project),
  };
  const button = (id) => menu.querySelector(`[data-export="${id}"]`);

  // What can be exported is worked out each time the menu opens. A button that cannot be used says why underneath.
  function refresh() {
    const project = hooks.getProject();
    const info = project ? chapterInfo(project) : null;
    const ready = { story: info?.written > 0, cards: Boolean(project), next: Boolean(info?.done) };
    for (const [id, on] of Object.entries(ready)) {
      button(id).disabled = !on;
      const why = menu.querySelector(`[data-why="${id}"]`);
      if (why) why.hidden = on;
    }
  }

  menu.addEventListener("toggle", () => { if (menu.open) refresh(); });
  for (const [id, run] of Object.entries(EXPORTS)) {
    button(id).addEventListener("click", () => {
      menu.open = false;
      const project = hooks.getProject();
      if (project) run(project);
    });
  }
  document.addEventListener("click", (event) => { if (!menu.contains(event.target)) menu.open = false; });
  menu.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !menu.open) return;
    menu.open = false;
    menu.querySelector("summary").focus();
  });
}
