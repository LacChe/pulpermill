# User guide

Pulpermill guides a story from a small set of foundation cards to a sequence of reviewed chapters. The model proposes content and changes; the browser keeps the project state and the user decides what to keep.

## The workflow at a glance

```mermaid
flowchart LR
    A[Create or open project] --> B[Fill and edit cards]
    B --> C[Resolve blocking issues]
    C --> D[Run story-start checks]
    D --> E[Lock story foundation]
    E --> F[Choose cast and spotlight]
    F --> G[Plan the chapter]
    G --> H[Review the beat]
    H --> I[Generate the chapter]
    I --> J[Review text and changes]
    J -->|accept and continue| F
    J -->|regenerate or revise| F
    J --> L[Save or export]
```

## 1. Create or open a project

Start with a new project or open an existing project file. The browser loads the project into its active state. Project files contain the story foundation and the story records created as chapters are developed.

You can also import project material where the application provides an import option. Imported content remains editable until it passes the relevant validation and lock rules.

## 2. Fill the story cards

Build the story foundation by editing these cards:

| Card | What it establishes |
|---|---|
| **Style** | Narrative voice and writing qualities |
| **Characters** | People who may take part in the story |
| **World** | Places, objects, groups, rules, and terms |
| **Entanglements** | Relationships and holdings |
| **Setup** | Protagonist, ordinary situation, disruption, chapter count, and the maximum words per chapter |
| **Outline** | The beat planned for each chapter |

You can enter values yourself or use model-assisted filling where available. Model filling proposes card content; it does not bypass the browser’s validation or permanently replace your project without the result being applied.

## 3. Resolve blocking issues

Before the story can start, required values and blocking validation issues must be resolved. Warnings are guidance: they may identify a questionable value without preventing you from continuing.

```mermaid
flowchart TD
    A[Edit card] --> B{Validation result}
    B -->|blocking issue| C[Fix the value]
    C --> A
    B -->|warning| D[Review and decide]
    D --> A
    B -->|ready| E[Continue]
```

The browser is responsible for deciding whether the project can proceed. A model judgment can provide additional information, but it does not replace the project’s structural checks.

## 4. Start the story

Starting the story runs the story-start checks, including the style-fit check for the protagonist and style.

When the story starts, the five foundation cards are locked:

- Style
- Characters
- World
- Entanglements
- Setup

The Outline remains available for shaping upcoming chapters. Later chapter work uses the foundation as the stable base and incorporates accepted changes through the effective state.

> **Important:** Starting the story is the transition from preparing the foundation to developing chapters. Review the foundation before starting because its main cards are no longer ordinary editing surfaces afterward.

## 5. Prepare a chapter

Before planning, choose the context for the next chapter. The browser prepares an effective project state using the foundation and accepted changes from earlier chapters. It then selects the cast and relevant context for the chapter.

The chapter context can include a spotlight relationship, pressure, location, time, and selected world material.

```mermaid
flowchart LR
    A[Foundation cards] --> C[Effective project state]
    B[Accepted earlier shifts] --> C
    C --> D[Choose cast and context]
    D --> E[Plan request]
```

## 6. Plan the chapter

Optionally, route the story first. The Route button (and "Route, then plan and write") asks the model, once, which tie and which rule or object each remaining chapter is built on, and what part it plays in the story. The picks appear in the Outline as beats with a tie, a role and a note but no plan yet, and you can undo them. Chapters that are already planned are kept. Planning and writing then follow the route, and the writer ends each chapter with something the next one can pick up.

Use the Plan action to request a structured beat for the next chapter. The plan describes the immediate situation the writer should develop, including:

- Chapter number
- Location
- Time
- Cast
- Spotlight
- Pressure
- Aim
- Plan
- Intended outcome

Review the proposed beat before generating prose. A plan is a useful point to correct direction: it is cheaper to change the scene’s aim or cast before writing the chapter.

## 7. Generate and review the chapter

Use Generate after the beat is ready. The generation operation produces:

1. Chapter prose
2. A summary of what happened
3. A summary of what changed
4. Proposed relationship shifts, where applicable

```mermaid
sequenceDiagram
    participant U as User
    participant B as Browser
    participant A as Backend
    participant M as Model

    U->>B: Generate chapter
    B->>A: Send current context and beat
    A->>M: Run generation flow
    M-->>A: Prose and structured results
    A-->>B: Return generation result
    B-->>U: Show chapter and proposed changes
```

The result is shown for review. The model does not directly mutate the project. The browser validates the returned references and applies the accepted result to the project state.

## 8. Continue, revise, or regenerate

After reviewing a chapter, you can:

- Continue to the next chapter
- Regenerate the current chapter
- Revise the available planning context and generate again
- Undo or reject an applied result where the interface provides that option

When a chapter result is accepted, its chapter record, event summary, and applicable shifts become available to later chapter planning.

```mermaid
flowchart TD
    A[Review chapter] --> B{What should happen next?}
    B -->|Keep it| C[Commit chapter result]
    C --> D[Plan next chapter]
    B -->|Try again| E[Regenerate]
    E --> A
    B -->|Change direction| F[Revise beat or context]
    F --> D
```

## 9. Save

**Save** in the top bar downloads the project file. It holds everything needed to continue, including partway through a story.

## 10. Export

**Export** in the top bar gives:

| Choice | File | Available |
|---|---|---|
| Story | Every written chapter as markdown | Once a chapter is written |
| Cards | A zip of Style, each character, World and Entanglements, as they were before the story. Unzip it to use **Import card…** | Always |
| Next project | A new project file with the cards as the story left them and everything else blank | Once every chapter is written |

Open the next project to start another story from where this one ended. Making it asks the model to update each character from what happened in the chapters, with a progress bar and **Stop**. If one character cannot be updated, they are carried over unchanged and named in a notice. The World carries over as it was.

## A small example

Imagine a project with:

| Area | Example |
|---|---|
| Style | Close, past-tense harbor noir |
| Characters | Mara, a harbor clerk; Iven, her estranged brother |
| World | A customs office and a lighthouse on the Salt Coast |
| Entanglement | Mara distrusts Iven; Iven holds the lighthouse key |
| Setup | The lighthouse signal changes during Mara’s ordinary shift |
| Beat | Mara confronts Iven at the customs office |

The user can then:

1. Review the foundation and start the story.
2. Select Mara and Iven for the chapter cast.
3. Plan the confrontation.
4. Review the proposed aim, pressure, and outcome.
5. Generate the chapter.
6. Review the prose and the proposed change to the relationship.
7. Accept the result so the next chapter can use the updated effective relationship state.

## What remains under user control

Pulpermill keeps the user in control of the project at each important boundary:

- Card values are editable before their story-start locks apply.
- Plans can be reviewed before prose is generated.
- Generated prose and structured changes can be reviewed before they become project state.
- Earlier results can be regenerated or undone where the interface supports it.
- The browser owns saving and exporting the project.
