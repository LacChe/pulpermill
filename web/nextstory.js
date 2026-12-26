// The next project: what "Export → Next project" writes once every chapter is written. It is an ordinary project that stands on
// its own: the cards as the story left them, and everything that belonged to the finished story left blank. The model says how
// the characters ended up (finishRequest); the rest is worked out here. No DOM, so Node can test it.

import { envelope, newId, newProject } from "./logic.js";
import { usedIds } from "./generate.js";
import { foldAll } from "./effective.js";
import { chapterInfo, eventsInWords } from "./plan.js";

// Asks the model who each character is now. It is sent their cards as they were before the story, the opening, and every
// chapter's events. null while a chapter is still to write.
export function finishRequest(schema, project) {
  if (!chapterInfo(project).done) return null;
  const { protagonist = "", normal = "", disruption = "" } = project.setup ?? {};
  return {
    ...envelope(schema, project, "finish"),
    setup: { protagonist, normal, disruption },
    protagonist,
    characters: structuredClone(foldAll(project).characters ?? []),
    events: eventsInWords(project),
  };
}

// A new project, or null while a chapter is still to write. Only what is named here is carried over; `project` is never changed.
// `updates` is the model's answer ([{id, changes}]): each changed field replaces the old one, and the items of a new list get ids.
// Character and world item ids stay the same, so links between cards still hold.
export function nextProject(schema, project, updates = []) {
  if (!chapterInfo(project).done) return null;
  const cards = foldAll(project);     // a copy of the project with every recorded change applied
  const taken = usedIds(cards);
  for (const { id, changes } of updates) {
    const person = (cards.characters ?? []).find((c) => c.id === id);
    if (!person) continue;
    for (const [key, value] of Object.entries(changes)) {
      person[key] = Array.isArray(value) ? value.map((item) => {
        const itemId = newId([...taken]);
        taken.add(itemId);
        return { id: itemId, ...item };
      }) : value;
    }
  }
  const next = { ...newProject(schema, project.output_language), title: project.title ?? "" };
  for (const id of ["style", "characters", "world", "entanglements"]) if (cards[id] !== undefined) next[id] = cards[id];
  return next;
}
