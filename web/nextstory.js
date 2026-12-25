// The next project: what "Export → Next project" writes once every chapter is written. It is an ordinary project that stands on
// its own: the cards as the story left them, and everything that belonged to the finished story left blank. No DOM, so Node can
// test it.

import { newProject } from "./logic.js";
import { foldAll } from "./effective.js";
import { chapterInfo } from "./plan.js";

// A new project, or null while a chapter is still to write. Only what is named here is carried over; `project` is never changed.
// Character and world item ids stay the same, so a change worked out from the finished story can be applied to the result.
export function nextProject(schema, project) {
  if (!chapterInfo(project).done) return null;
  const cards = foldAll(project);     // a copy of the project with every recorded change applied
  const next = { ...newProject(schema, project.output_language), title: project.title ?? "" };
  for (const id of ["style", "characters", "world", "entanglements"]) if (cards[id] !== undefined) next[id] = cards[id];
  return next;
}
