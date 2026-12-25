// The Export menu in the top bar: the story as one markdown file, the cards as one zip, and the next project. The menu is a
// <details> element in index.html; this gives its buttons their work and closes it. (The project file is the Save button's.)
// Nothing here calls the model.
import { storyMarkdown, storyFileName, cardFiles, cardsZipName, nextFileName } from "./exporting.js";
import { nextProject } from "./nextstory.js";
import { projectSnapshot } from "./logic.js";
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

// hooks: {schema(), getProject(), notice(text)}
export function mountExportMenu(menu, hooks) {
  const EXPORTS = {
    story: (project) => download(storyFileName(project), storyMarkdown(project), "text/markdown"),
    cards: (project) => download(cardsZipName(project), makeZip(cardFiles(hooks.schema(), project)), "application/zip"),
    next: (project) => {
      const next = nextProject(hooks.schema(), project);
      if (!next) return;
      const file = nextFileName(project);
      download(file, projectSnapshot(hooks.schema(), next), "application/json");
      hooks.notice(fill(STRINGS.nextDone, { file }));
    },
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
